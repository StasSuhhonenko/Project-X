/** Keyed browser save slots: storage failures cannot publish or replace a valid
 * save, and no operation on one slot disturbs another. */
import { describe, expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { SAVE_SCHEMA_VERSION } from '../../src/persistence/save-snapshot';
import {
  createIndexedDbSaveSlots,
  loadCurrentGame,
  saveCurrentGame,
} from '../../src/platform/browser/indexeddb-save-slot';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { createMemoryIndexedDb } from '../fixtures/memory-indexeddb';

const module = createGameModule(demo, rules);
const create = () => {
  const store = createAppStore(module);
  store.getState().startGame('surveyor');
  return store;
};
const SLOTS = ['one', 'two', 'three'];
const DATABASE = 'project-x-save-example';

describe('keyed browser save slots', () => {
  it('names the database directly from the module id', async () => {
    const opened: string[] = [];
    const factory = {
      open: (name: string) => {
        opened.push(name);
        throw new Error('test open failure');
      },
    } as unknown as IDBFactory;
    await expect(createIndexedDbSaveSlots('independent-example', SLOTS, factory).list()).rejects.toThrow(
      'test open failure'
    );
    expect(opened).toEqual(['project-x-save-independent-example']);
  });

  it('lists, writes, reads and deletes each slot independently', async () => {
    const memory = createMemoryIndexedDb();
    const slots = createIndexedDbSaveSlots('example', SLOTS, memory.factory);
    expect(await slots.list()).toEqual(SLOTS.map(id => ({ id, kind: 'empty' })));
    await slots.write('two', '"second"');
    await slots.write('three', '"third"');
    expect(await slots.read('one')).toBeNull();
    expect(await slots.read('two')).toBe('"second"');
    expect(await slots.list()).toEqual([
      { id: 'one', kind: 'empty' },
      { id: 'two', kind: 'stored', json: '"second"' },
      { id: 'three', kind: 'stored', json: '"third"' },
    ]);
    await slots.remove('two');
    expect(await slots.read('two')).toBeNull();
    expect(await slots.read('three')).toBe('"third"');
    expect(memory.version(DATABASE)).toBe(2);
    await expect(slots.write('four', '{}')).rejects.toThrow('Unknown save slot four');
  });

  it('keeps that slot and every other slot after an aborted write or delete', async () => {
    const memory = createMemoryIndexedDb();
    const slots = createIndexedDbSaveSlots('example', SLOTS, memory.factory);
    await slots.write('one', '"first"');
    await slots.write('two', '"second"');
    memory.failNext('readwrite');
    await expect(slots.write('one', '"replacement"')).rejects.toThrow('aborted');
    memory.failNext('readwrite');
    await expect(slots.remove('two')).rejects.toThrow('aborted');
    expect(memory.records(DATABASE)).toEqual({ one: '"first"', two: '"second"' });
  });

  it('reports a failed request with its own error only after the transaction aborts', async () => {
    const memory = createMemoryIndexedDb();
    const slots = createIndexedDbSaveSlots('example', SLOTS, memory.factory);
    await slots.write('one', '"first"');
    memory.failNextRequest();
    await expect(slots.write('one', '"replacement"')).rejects.toThrow('injected request failure');
    expect(memory.records(DATABASE)).toEqual({ one: '"first"' });
  });

  it('lists a corrupt record as unreadable without hiding the other slots', async () => {
    const memory = createMemoryIndexedDb();
    memory.seed(DATABASE, 2, { one: { not: 'a string' }, two: '"second"' });
    const slots = createIndexedDbSaveSlots('example', SLOTS, memory.factory);
    expect(await slots.list()).toEqual([
      { id: 'one', kind: 'unreadable' },
      { id: 'two', kind: 'stored', json: '"second"' },
      { id: 'three', kind: 'empty' },
    ]);
    await expect(slots.read('one')).rejects.toThrow('invalid data');
  });

  it('moves the version 1 record into the first slot while upgrading', async () => {
    const memory = createMemoryIndexedDb();
    memory.seed(DATABASE, 1, { active: '"old single save"' });
    const slots = createIndexedDbSaveSlots('example', SLOTS, memory.factory);
    expect(await slots.read('one')).toBe('"old single save"');
    expect(memory.records(DATABASE)).toEqual({ one: '"old single save"' });
    expect(memory.version(DATABASE)).toBe(2);
  });

  it('leaves the version 1 record untouched when the upgrade aborts', async () => {
    const memory = createMemoryIndexedDb();
    memory.seed(DATABASE, 1, { active: '"old single save"' });
    memory.failNext('upgrade');
    await expect(createIndexedDbSaveSlots('example', SLOTS, memory.factory).list()).rejects.toThrow(
      'Could not open browser save storage'
    );
    expect(memory.version(DATABASE)).toBe(1);
    expect(memory.records(DATABASE)).toEqual({ active: '"old single save"' });
  });

  it('keeps the single-slot record in place for a module without slots', async () => {
    const memory = createMemoryIndexedDb();
    memory.seed(DATABASE, 1, { active: '"single"' });
    const slots = createIndexedDbSaveSlots('example', ['active'], memory.factory);
    expect(await slots.read('active')).toBe('"single"');
  });

  it('stores JSON and reconstructs a fresh game session through snapshot validation', async () => {
    const memory = createMemoryIndexedDb();
    const slots = createIndexedDbSaveSlots('example', SLOTS, memory.factory);
    const first = create();
    Array.from({ length: 6 }).forEach(() =>
      first.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, accelerate: true })
    );
    await saveCurrentGame(first, slots, 'two');
    expect(JSON.parse((await slots.read('two'))!)).toMatchObject({
      saveSchemaVersion: SAVE_SCHEMA_VERSION,
      module: { id: 'demo' },
    });
    const reopened = createAppStore(module);
    expect(await loadCurrentGame(reopened, slots, 'two')).toBe(true);
    expect(reopened.getState().world).toEqual(first.getState().world);
    expect(reopened.getState().screen).toBe('game');
    expect(reopened.getState().sessionRevision).toBe(1);
    reopened.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    first.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(reopened.getState().world).toEqual(first.getState().world);
  });

  it('keeps the active world for empty, corrupt, incompatible and unavailable storage', async () => {
    const memory = createMemoryIndexedDb();
    const live = create();
    const initial = live.getState();
    const snapshot = live.getState().captureSaveSnapshot();
    memory.seed(DATABASE, 2, {
      two: '{',
      three: JSON.stringify({ ...snapshot, module: { ...snapshot.module, id: 'other' } }),
    });
    const slots = createIndexedDbSaveSlots('example', SLOTS, memory.factory);
    expect(await loadCurrentGame(live, slots, 'one')).toBe(false);
    await expect(loadCurrentGame(live, slots, 'two')).rejects.toThrow('valid JSON');
    await expect(loadCurrentGame(live, slots, 'three')).rejects.toThrow();
    await expect(createIndexedDbSaveSlots(module.definition.id, SLOTS, null).list()).rejects.toThrow('unavailable');
    expect(live.getState()).toBe(initial);
  });
});
