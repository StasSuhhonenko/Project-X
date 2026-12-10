/** S19 service checks: storage failures cannot publish or replace a valid save. */
import { describe, expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { SAVE_SCHEMA_VERSION } from '../../src/persistence/save-snapshot';
import {
  createIndexedDbSaveSlot,
  loadCurrentGame,
  saveCurrentGame,
  type SaveSlotStorage,
} from '../../src/platform/browser/indexeddb-save-slot';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';

const module = createGameModule(demo, rules);
const create = () => {
  const store = createAppStore(module);
  store.getState().startGame('surveyor');
  return store;
};

describe('single browser save slot service', () => {
  it('names the database directly from the module id', async () => {
    const opened: string[] = [];
    const factory = {
      open: (name: string) => {
        opened.push(name);
        throw new Error('test open failure');
      },
    } as unknown as IDBFactory;
    await expect(createIndexedDbSaveSlot('independent-example', factory).read()).rejects.toThrow('test open failure');
    expect(opened).toEqual(['project-x-save-independent-example']);
  });

  it('stores JSON and reconstructs a fresh game session through S18 validation', async () => {
    let saved: string | null = null;
    const slot: SaveSlotStorage = {
      read: async () => saved,
      write: async json => {
        saved = json;
      },
    };
    const first = create();
    Array.from({ length: 6 }).forEach(() =>
      first.getState().advanceWorld({
        ...IDLE_PLAYER_CONTROLS,
        accelerate: true,
      })
    );
    await saveCurrentGame(first, slot);
    expect(JSON.parse(saved!)).toMatchObject({ saveSchemaVersion: SAVE_SCHEMA_VERSION, module: { id: 'demo' } });
    const reopened = createAppStore(module);
    expect(await loadCurrentGame(reopened, slot)).toBe(true);
    expect(reopened.getState().world).toEqual(first.getState().world);
    expect(reopened.getState().screen).toBe('game');
    expect(reopened.getState().sessionRevision).toBe(1);
    reopened.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    first.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(reopened.getState().world).toEqual(first.getState().world);
  });

  it('preserves the last valid save after an interrupted replacement', async () => {
    let saved: string | null = null;
    let failWrite = false;
    const slot: SaveSlotStorage = {
      read: async () => saved,
      write: async json => {
        if (failWrite) throw new Error('quota failure');
        saved = json;
      },
    };
    const live = create();
    await saveCurrentGame(live, slot);
    const previousJson = saved;
    live.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, accelerate: true });
    const currentWorld = live.getState().world;
    failWrite = true;
    await expect(saveCurrentGame(live, slot)).rejects.toThrow('quota failure');
    expect(saved).toBe(previousJson);
    expect(live.getState().world).toBe(currentWorld);
    const reopened = createAppStore(module);
    expect(await loadCurrentGame(reopened, slot)).toBe(true);
    expect(reopened.getState().world!.tick).toBe(0);
  });

  it('keeps the active world for empty, corrupt and unavailable storage', async () => {
    const live = create();
    const initial = live.getState();
    expect(await loadCurrentGame(live, { read: async () => null, write: async () => {} })).toBe(false);
    await expect(loadCurrentGame(live, { read: async () => '{', write: async () => {} })).rejects.toThrow('valid JSON');
    const snapshot = live.getState().captureSaveSnapshot();
    const incompatible = JSON.stringify({ ...snapshot, module: { ...snapshot.module, id: 'other' } });
    await expect(loadCurrentGame(live, { read: async () => incompatible, write: async () => {} })).rejects.toThrow();
    await expect(createIndexedDbSaveSlot(module.definition.id, null).read()).rejects.toThrow('unavailable');
    expect(live.getState()).toBe(initial);
  });
});
