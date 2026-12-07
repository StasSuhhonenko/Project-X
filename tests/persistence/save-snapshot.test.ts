/** S18 validation, publication and replay against independent module content. */
import { describe, expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import type { CargoPods } from '../../src/features/cargo/cargo-state';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';

const gameModule = createGameModule(demo, rules);
const create = () => {
  const store = createAppStore(gameModule);
  store.getState().startGame('surveyor');
  return store;
};

describe('versioned save snapshots', () => {
  it('rejects prior module format and pack snapshots without publishing a world', () => {
    const store = create();
    const before = store.getState();
    const current = before.captureSaveSnapshot();
    let publications = 0;
    const unsubscribe = store.subscribe(() => {
      publications += 1;
    });
    [
      { ...current, module: { ...current.module, schemaVersion: 7, version: '0.6.0' } },
      { ...current, module: { ...current.module, version: '0.6.0' } },
    ].forEach(input => {
      expect(() => store.getState().restoreSaveSnapshot(input)).toThrow();
      expect(store.getState()).toBe(before);
    });
    expect(publications).toBe(0);
    unsubscribe();
  });

  it('accepts a full hold and rejects combined or unsafe excess cargo before publication', () => {
    const store = create();
    const base = store.getState().captureSaveSnapshot();
    const withCargo = (cargo: CargoPods) => ({
      ...base,
      world: {
        ...base.world,
        entities: base.world.entities.map(entity =>
          entity.kind === 'player-ship' ? { ...entity, inventory: { ...entity.inventory, cargo } } : entity
        ),
      },
    });
    // Independent authored vessel capacity is twelve tons. Different goods
    // share the same hold; validating each quantity separately is insufficient.
    const fullCargo = [
      { slot: 0, goodsId: 'survey-crystals', tons: 7 },
      { slot: 1, goodsId: 'copper-filament', tons: 5 },
    ];
    store.getState().restoreSaveSnapshot(withCargo(fullCargo));
    expect(selectPlayerEntity(store.getState().world!).inventory.cargo).toEqual(fullCargo);
    const full = store.getState();
    let publications = 0;
    const unsubscribe = store.subscribe(() => {
      publications += 1;
    });
    [
      withCargo([
        { slot: 0, goodsId: 'survey-crystals', tons: 7 },
        { slot: 1, goodsId: 'copper-filament', tons: 6 },
      ]),
      withCargo([
        { slot: 0, goodsId: 'survey-crystals', tons: Number.MAX_SAFE_INTEGER },
        { slot: 1, goodsId: 'copper-filament', tons: 1 },
      ]),
    ].forEach(input => {
      expect(() => store.getState().restoreSaveSnapshot(input)).toThrow(/cargo.*(?:capacity|quantity|limits)/i);
      expect(store.getState()).toBe(full);
    });
    unsubscribe();
    expect(publications).toBe(0);
    expect(store.getState().captureSaveSnapshot().world).toEqual(full.world);
  });

  it('keeps resource variants distinct across fresh starts, restart and deterministic restore', () => {
    // Two independently authored paths use the same vessel and world. Their
    // start IDs are the durable identity of different initial resource choices;
    // no mutable preview state or module-specific request object is required.
    const base = demo.starts[0]!;
    const variants = createGameModule(
      {
        ...demo,
        starts: [
          {
            ...base,
            id: 'survey-grant',
            label: 'Survey with a grant',
            player: { ...base.player, resources: { credits: 375, fuel: 20 } },
          },
          {
            ...base,
            id: 'survey-independent',
            label: 'Independent survey',
            player: { ...base.player, resources: { credits: 125, fuel: 20 } },
          },
        ],
      },
      rules
    );

    [
      ['survey-grant', 375],
      ['survey-independent', 125],
    ].forEach(([startId, credits]) => {
      const initial = variants.definition.starts.find(start => start.id === startId)!;
      const uninterrupted = createAppStore(variants);
      uninterrupted.getState().startGame(initial.id);
      const fresh = uninterrupted.getState().world!;
      expect(selectPlayerEntity(fresh).inventory.resources.credits).toBe(credits);
      uninterrupted.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, accelerate: true });
      const snapshot = JSON.parse(JSON.stringify(uninterrupted.getState().captureSaveSnapshot()));
      const restored = createAppStore(variants);
      restored.getState().restoreSaveSnapshot(snapshot);
      [uninterrupted, restored].forEach(store => {
        Array.from({ length: 4 }).forEach(() => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
      });
      expect(restored.getState().world).toEqual(uninterrupted.getState().world);
      expect(restored.getState().activeStartId).toBe(initial.id);
      restored.getState().restartGame();
      expect(restored.getState().world).toEqual(fresh);
      expect(selectPlayerEntity(restored.getState().world!).inventory.resources.credits).toBe(credits);
    });
  });

  it('round trips through JSON and continues the same route and ticks', () => {
    const uninterrupted = create();
    Array.from({ length: 7 }).forEach(() =>
      uninterrupted.getState().advanceWorld({
        ...IDLE_PLAYER_CONTROLS,
        accelerate: true,
      })
    );
    uninterrupted.getState().selectDestination({ destinationSystemId: 2 });
    const saved = JSON.parse(JSON.stringify(uninterrupted.getState().captureSaveSnapshot()));
    const resumed = createAppStore(gameModule);
    resumed.getState().restoreSaveSnapshot(saved);
    expect(resumed.getState().world).toEqual(uninterrupted.getState().world);
    expect(Object.isFrozen(resumed.getState().world)).toBe(true);
    expect(resumed.getState().activeStartId).toBe('surveyor');
    expect(resumed.getState().sessionRevision).toBe(1);
    [uninterrupted, resumed].forEach(store => {
      Array.from({ length: 5 }).forEach(() => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
      const arrival = store.getState().travelToSelectedDestination();
      expect(arrival).not.toBeNull();
      store.getState().finishTravel(arrival!);
      Array.from({ length: 8 }).forEach(() => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
    });
    expect(resumed.getState().world).toEqual(uninterrupted.getState().world);
    resumed.getState().restartGame();
    expect(selectPlayerEntity(resumed.getState().world!).location.systemId).toBe(1);
  });

  it('rejects incompatible and corrupted input without any store publication', () => {
    const store = create();
    const original = store.getState();
    const base = JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot()));
    // The only pin of the current save format; a bump should be a deliberate edit here.
    expect(base.saveSchemaVersion).toBe(24);
    let publications = 0;
    const unsubscribe = store.subscribe(() => {
      publications += 1;
    });
    const rejected = [
      { ...base, saveSchemaVersion: 0 },
      { ...base, module: { ...base.module, schemaVersion: 6 } },
      { ...base, module: { ...base.module, id: 'other-game' } },
      { ...base, module: { ...base.module, version: 'next-release' } },
      { ...base, startId: 'unknown-start' },
      { ...base, world: { ...base.world, randomState: -1 } },
      { ...base, world: { ...base.world, selectedDestinationSystemId: 999 } },
      {
        ...base,
        world: {
          ...base.world,
          entities: base.world.entities.map((entity: { kind: string }) =>
            entity.kind === 'player-ship' ? { ...entity, definitionId: 999 } : entity
          ),
        },
      },
      {
        ...base,
        world: {
          ...base.world,
          entities: base.world.entities.filter((entity: { kind: string }) => entity.kind !== 'planet'),
        },
      },
      {
        ...base,
        world: {
          ...base.world,
          entities: base.world.entities.map(
            (entity: { kind: string; location: { position: { x: number; y: number } } }) =>
              entity.kind === 'planet'
                ? {
                    ...entity,
                    location: {
                      ...entity.location,
                      position: { ...entity.location.position, x: entity.location.position.x + 1 },
                    },
                  }
                : entity
          ),
        },
      },
      { ...base, unexpected: true },
    ];
    rejected.forEach(input => expect(() => store.getState().restoreSaveSnapshot(input)).toThrow());
    unsubscribe();
    expect(publications).toBe(0);
    expect(store.getState()).toBe(original);
  });

  it('refuses to snapshot a pending travel presentation and clears it on restore', () => {
    const store = create();
    const stable = store.getState().captureSaveSnapshot();
    store.getState().selectDestination({ destinationSystemId: 2 });
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(() => store.getState().captureSaveSnapshot()).toThrow('Travel must finish');
    store.getState().restoreSaveSnapshot(stable);
    expect(store.getState().world).toEqual(stable.world);
    store.getState().rollbackFailedTravel(arrival);
    expect(store.getState().world).toEqual(stable.world);
    expect(() => store.getState().captureSaveSnapshot()).not.toThrow();
  });
});
