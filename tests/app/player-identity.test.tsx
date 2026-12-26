/** Authored and edited display names cross one validated start/save boundary. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EntryPresentation } from '../../modules/demo/entry-presentation';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createEntryStartIntent } from '../../src/app/entry-start-intent';
import { createSceneSound } from '../../src/app/scene-sound';
import { createGameModule } from '../../src/content/game-module';
import { SAVE_SCHEMA_VERSION } from '../../src/persistence/save-snapshot';
import { saveCurrentGame, type SaveSlotStorage } from '../../src/platform/browser/indexeddb-save-slot';
import { parseGameJson } from '../../src/platform/browser/save-file-transfer';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { PlayerIdentitySchema } from '../../src/simulation/model/player-identity';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { GameHudReadout } from '../../src/ui/game-hud-readout';
import { selectGameHudView } from '../../src/ui/game-hud-view';

const gameModule = createGameModule(demo, rules);
const edited = Object.freeze({
  captainName: '  Tess <&>  ',
  shipName: '',
  governmentName: 'Independent research',
});

describe('validated display identity', () => {
  it('hands off only names atomically without changing authored resources or government definitions', () => {
    const store = createAppStore(gameModule);
    const authored = gameModule.definition.starts[0]!.player;
    const governments = JSON.stringify(gameModule.definition.governments);
    const request = { ...edited };
    let publications = 0;
    const unsubscribe = store.subscribe(() => {
      publications += 1;
    });
    store.getState().startGame('surveyor', request);
    const player = selectPlayerEntity(store.getState().world!);
    expect(publications).toBe(1);
    expect(player.identity).toEqual({ ...edited, raceId: null });
    expect(player.identity).not.toBe(request);
    expect(Object.isFrozen(player.identity)).toBe(true);
    expect(player.inventory.resources).toEqual(authored.resources);
    expect(player.condition.hull).toBe(authored.hull);
    Object.assign(request, { captainName: 'Replacement' });
    expect(player.identity?.captainName).toBe(edited.captainName);
    expect(JSON.stringify(gameModule.definition.governments)).toBe(governments);
    unsubscribe();
  });

  it('preserves empty, whitespace, Unicode and long names without trimming or coercion', () => {
    const identity = { captainName: '', shipName: '  \t  ', governmentName: '航海' + 'x'.repeat(12000) };
    const store = createAppStore(gameModule);
    store.getState().startGame('surveyor', identity);
    expect(selectPlayerEntity(store.getState().world!).identity).toEqual({ ...identity, raceId: null });
  });

  it('rejects malformed edits before any publication, including during a pending arrival', () => {
    const store = createAppStore(gameModule);
    store.getState().startGame('surveyor', edited);
    store.getState().selectDestination({ destinationSystemId: 2 });
    const departure = store.getState().world!;
    const arrival = store.getState().travelToSelectedDestination()!;
    const before = store.getState();
    let publications = 0;
    const unsubscribe = store.subscribe(() => {
      publications += 1;
    });
    const invalid: unknown[] = [
      null,
      {},
      { ...edited, captainName: 1 },
      { ...edited, shipName: null },
      { ...edited, governmentName: undefined },
      { ...edited, resources: { credits: 999999 } },
      ...['\r', '\n', '\u2028', '\u2029'].map(separator => ({ ...edited, shipName: 'bad' + separator + 'name' })),
    ];
    invalid.forEach(input => {
      expect(() => store.getState().startGame('surveyor', input as typeof edited)).toThrow();
      expect(store.getState()).toBe(before);
    });
    expect(() => store.getState().startGame('missing', edited)).toThrow();
    expect(publications).toBe(0);
    expect(() => store.getState().captureSaveSnapshot()).toThrow('Travel must finish');
    store.getState().rollbackFailedTravel(arrival);
    expect(store.getState().world).toBe(departure);
    unsubscribe();
  });

  it('retains names across travel/save/restore and deterministic continuation; restart uses authored defaults', () => {
    const uninterrupted = createAppStore(gameModule);
    uninterrupted.getState().startGame('surveyor', edited);
    uninterrupted.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, accelerate: true });
    const snapshot = JSON.parse(JSON.stringify(uninterrupted.getState().captureSaveSnapshot()));
    expect(snapshot.saveSchemaVersion).toBe(SAVE_SCHEMA_VERSION);
    const restored = createAppStore(gameModule);
    restored.getState().restoreSaveSnapshot(snapshot);
    [uninterrupted, restored].forEach(store => {
      store.getState().selectDestination({ destinationSystemId: 2 });
      const arrival = store.getState().travelToSelectedDestination()!;
      store.getState().finishTravel(arrival);
      Array.from({ length: 4 }).forEach(() => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
    });
    expect(restored.getState().world).toEqual(uninterrupted.getState().world);
    expect(selectPlayerEntity(restored.getState().world!).identity).toEqual({ ...edited, raceId: null });
    restored.getState().restartGame();
    expect(selectPlayerEntity(restored.getState().world!).identity).toEqual(
      gameModule.definition.starts[0]!.player.identity
    );
    expect(selectPlayerEntity(restored.getState().world!).identity).not.toEqual({ ...edited, raceId: null });
  });

  it('rejects old and malformed imported identities without changing the world or separate stored slot', async () => {
    const store = createAppStore(gameModule);
    store.getState().startGame('surveyor', edited);
    let stored: string | null = null;
    const slot: SaveSlotStorage = {
      list: async () => [],
      read: async () => stored,
      write: async (_id, json) => {
        stored = json;
      },
      remove: async () => {},
    };
    await saveCurrentGame(store, slot, 'active');
    const saved = stored;
    const before = store.getState();
    const snapshot = before.captureSaveSnapshot();
    const invalid = [
      { ...snapshot, saveSchemaVersion: 1 },
      { ...snapshot, module: { ...snapshot.module, version: '0.8.0' } },
      ...[undefined, {}, { ...edited, captainName: [] }, { ...edited, shipName: 'bad\nname' }].map(identity => ({
        ...snapshot,
        world: {
          ...snapshot.world,
          entities: snapshot.world.entities.map(entity =>
            entity.kind === 'player-ship' ? { ...entity, identity } : entity
          ),
        },
      })),
    ];
    invalid.forEach(input => {
      expect(() => store.getState().restoreSaveSnapshot(parseGameJson(JSON.stringify(input)))).toThrow();
      expect(store.getState()).toBe(before);
      expect(stored).toBe(saved);
    });
  });

  it('supports modules that omit identity without inventing names', () => {
    const withoutIdentity = {
      ...demo,
      starts: demo.starts.map(start => {
        const { identity: _identity, ...player } = start.player;
        return { ...start, player };
      }),
    };
    const module = createGameModule(withoutIdentity, rules);
    const store = createAppStore(module);
    store.getState().startGame('surveyor');
    expect(selectPlayerEntity(store.getState().world!).identity).toBeNull();
    expect(store.getState().captureSaveSnapshot().saveSchemaVersion).toBe(SAVE_SCHEMA_VERSION);
    const resumed = createAppStore(module);
    resumed.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot())));
    resumed.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(selectPlayerEntity(resumed.getState().world!).identity).toBeNull();
    expect(PlayerIdentitySchema.safeParse({ ...edited, unexpected: true }).success).toBe(false);
  });

  it('rejects retained entry handles after start/restore/session replacement', () => {
    const store = createAppStore(gameModule);
    const entry = createEntryStartIntent(store, 0);
    entry('surveyor', edited);
    const playing = store.getState();
    entry('surveyor', { ...edited, shipName: 'Stale' });
    expect(store.getState()).toBe(playing);
    const snapshot = store.getState().captureSaveSnapshot();
    store.getState().returnToMenu();
    const returned = store.getState();
    entry('surveyor', edited);
    expect(store.getState()).toBe(returned);
    const current = createEntryStartIntent(store, returned.sessionRevision);
    store.getState().restoreSaveSnapshot(snapshot);
    store.getState().returnToMenu();
    const afterRestore = store.getState();
    current('surveyor', edited);
    expect(store.getState()).toBe(afterRestore);
  });

  it('exercises independent authored inputs and escapes committed names in the generic readout', () => {
    const entry = renderToStaticMarkup(
      <EntryPresentation
        sound={createSceneSound(undefined).player}
        audioTools={null}
        definition={gameModule.definition}
        onStart={() => undefined}
        saveTools={null}
      />
    );
    expect(entry).toContain('Captain name');
    expect(entry).toContain('Ship name');
    expect(entry).toContain('Government name');
    const store = createAppStore(gameModule);
    store.getState().startGame('surveyor', edited);
    const markup = renderToStaticMarkup(
      <GameHudReadout
        definition={gameModule.definition}
        view={selectGameHudView(store.getState())!}
        identity={selectPlayerEntity(store.getState().world!).identity}
        onReturnToMenu={() => undefined}
      />
    );
    expect(markup).toContain('Tess &lt;&amp;&gt;');
    expect(markup).toContain('Independent research');
    expect(markup).not.toContain('Tess <&>');
  });
});
