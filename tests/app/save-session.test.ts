/** Host save session: slot claims, guarded loading, arrival autosave and the
 * single-slot fallback, against in-memory IndexedDB. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { saveSlots as demoSaveSlots } from '../../modules/demo/save-slots';
import { createAppStore } from '../../src/app/app-store';
import { createEntryStartIntent } from '../../src/app/entry-start-intent';
import { createSaveSession, SAVE_BLOCKED_MESSAGE } from '../../src/app/save-session';
import type { ScenePreparation } from '../../src/app/scene-preparation';
import { createTerminalIntents } from '../../src/app/terminal-presentation';
import { createTravelLifecycle } from '../../src/app/travel-lifecycle';
import { createGameModule } from '../../src/content/game-module';
import { parseSaveSlotPolicy, type SaveSlotPolicyInput } from '../../src/persistence/save-slot-policy';
import { createSaveSnapshot } from '../../src/persistence/save-snapshot';
import { createIndexedDbSaveSlots, type SaveSlotStorage } from '../../src/platform/browser/indexeddb-save-slot';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { commitPlayerDurability } from '../../src/simulation/features/destruction';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { createMemoryIndexedDb } from '../fixtures/memory-indexeddb';
import { createTestScenes } from '../fixtures/spatial-presentation';

const gameModule = createGameModule(demo, rules);
const DATABASE = 'project-x-save-demo';
const claimingPolicy = parseSaveSlotPolicy({
  slotIds: ['a', 'b', 'c', 'd', 'e', 'f'],
  caption: snapshot => `${snapshot.startId} at ${snapshot.world.tick}`,
  claimOnStart: true,
  claimOnImport: true,
  manualSave: false,
  autosave: 'arrival',
  noFreeSlotMessage: 'No free slot.',
} satisfies SaveSlotPolicyInput);

afterEach(() => {
  vi.restoreAllMocks();
});

function setup(policyInput: SaveSlotPolicyInput | null = claimingPolicy, blocked = () => false) {
  const memory = createMemoryIndexedDb();
  const store = createAppStore(gameModule);
  const policy = policyInput === null ? null : parseSaveSlotPolicy(policyInput);
  const storage = createIndexedDbSaveSlots('demo', policy?.slotIds ?? ['active'], memory.factory);
  const downloads: string[] = [];
  const session = createSaveSession({
    store,
    gameModule,
    storage,
    policy,
    isSaveBlocked: blocked,
    download: json => downloads.push(json),
  });
  const start = async () => {
    createEntryStartIntent(store, store.getState().sessionRevision, session.startNewGame)('surveyor');
    await settle(session);
  };
  return { memory, store, storage, session, downloads, start };
}

/** Wait for queued operations and the fake database's timers. */
async function settle(session: { getSnapshot(): { busy: boolean } }) {
  await vi.waitFor(() => expect(session.getSnapshot().busy).toBe(false));
}

const snapshotJson = (tick = 0) => {
  const store = createAppStore(gameModule);
  store.getState().startGame('surveyor');
  Array.from({ length: tick }).forEach(() => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
  return JSON.stringify(store.getState().captureSaveSnapshot());
};
const file = (text: string, name = 'save.json') => new File([text], name, { type: 'application/json' });

describe('save slot claims', () => {
  it('starts a new game in the first empty slot without writing it', async () => {
    const { memory, store, session, start } = setup();
    memory.seed(DATABASE, 2, { a: snapshotJson(), c: snapshotJson() });
    await start();
    expect(store.getState().screen).toBe('game');
    expect(session.getSnapshot().currentSlotId).toBe('b');
    expect(Object.keys(memory.records(DATABASE))).toEqual(['a', 'c']);
  });

  it('refuses a new game with the module message when every slot is full', async () => {
    const { memory, store, session, start } = setup();
    memory.seed(DATABASE, 2, Object.fromEntries(claimingPolicy.slotIds.map(id => [id, snapshotJson()])));
    await start();
    expect(store.getState().screen).toBe('main-menu');
    expect(store.getState().world).toBeNull();
    expect(session.getSnapshot().startRefusal).toBe('No free slot.');
    session.abandonStart();
    expect(session.getSnapshot().startRefusal).toBeNull();
  });

  it('validates an imported file before claiming, then claims the first empty slot', async () => {
    const { memory, store, session } = setup();
    memory.seed(DATABASE, 2, Object.fromEntries(claimingPolicy.slotIds.map(id => [id, snapshotJson()])));
    await session.refresh();
    await session.importFile(file('{'));
    expect(session.getSnapshot().feedback).toEqual({ kind: 'error', message: 'The selected file is not valid JSON.' });
    const incompatible = JSON.parse(snapshotJson());
    incompatible.module.version = 'other';
    await session.importFile(file(JSON.stringify(incompatible)));
    expect(session.getSnapshot().feedback?.message).toContain('incompatible');
    await session.importFile(file(snapshotJson()));
    expect(session.getSnapshot().feedback).toEqual({ kind: 'error', message: 'No free slot.' });
    expect(store.getState().world).toBeNull();

    await session.remove('d');
    await session.importFile(file(snapshotJson(3), 'three.json'));
    expect(session.getSnapshot().feedback).toEqual({ kind: 'success', message: 'Imported three.json.' });
    expect(store.getState().world?.tick).toBe(3);
    expect(session.getSnapshot().currentSlotId).toBe('d');
    // The import is not written until the game saves.
    expect(memory.records(DATABASE).d).toBeUndefined();
  });
});

describe('play saved', () => {
  it('needs a selected occupied slot and reports a slot that fails validation', async () => {
    const { memory, store, session } = setup();
    memory.seed(DATABASE, 2, { a: snapshotJson(2), b: '{"broken": true}', c: 7 });
    await session.refresh();
    expect(session.getSnapshot().slots?.map(slot => [slot.state, slot.caption])).toEqual([
      ['saved', 'surveyor at 2'],
      ['unreadable', null],
      ['unreadable', null],
      ['empty', null],
      ['empty', null],
      ['empty', null],
    ]);
    await session.play();
    expect(session.getSnapshot().feedback).toEqual({ kind: 'error', message: 'Select a saved game first.' });
    session.select('d');
    expect(session.getSnapshot().selectedSlotId).toBeNull();

    session.select('b');
    await session.play();
    expect(session.getSnapshot().feedback?.kind).toBe('error');
    expect(store.getState().world).toBeNull();
    session.select('c');
    await session.play();
    expect(session.getSnapshot().feedback).toEqual({ kind: 'error', message: 'The saved slot contains invalid data.' });

    session.select('a');
    await session.play();
    expect(store.getState().world?.tick).toBe(2);
    expect(session.getSnapshot().currentSlotId).toBe('a');
  });

  it('deletes only a listed occupied slot and drops its selection', async () => {
    const { memory, session } = setup();
    memory.seed(DATABASE, 2, { a: snapshotJson(), b: snapshotJson() });
    await session.refresh();
    session.select('a');
    await session.remove('a');
    expect(memory.records(DATABASE)).toEqual({ b: snapshotJson() });
    expect(session.getSnapshot().selectedSlotId).toBeNull();
    expect(session.getSnapshot().slots?.[0]?.state).toBe('empty');
  });
});

describe('arrival autosave', () => {
  const prepare = vi.fn<ScenePreparation['prepare']>();
  const travel = (store: ReturnType<typeof createAppStore>, onArrivalSettled: () => void) => {
    store.getState().selectDestination({ destinationSystemId: 2 });
    prepare.mockResolvedValue(undefined);
    return createTravelLifecycle(
      store,
      gameModule,
      { departureDurationMs: 0 },
      vi.fn(),
      { ...createTestScenes(gameModule, store), prepare },
      undefined,
      onArrivalSettled
    );
  };

  it('saves the arrived world into the game slot once, as its report appears', async () => {
    const { memory, store, session, start } = setup();
    await start();
    const autosave = vi.fn(() => void session.autosave());
    const lifecycle = travel(store, autosave);
    lifecycle.depart();
    await vi.waitFor(() => expect(lifecycle.getSnapshot().phase).toBe('arriving'));
    expect(autosave).not.toHaveBeenCalled();
    lifecycle.onViewReady(2);
    lifecycle.onViewReady(2);
    // The report is still showing, but the arrival is committed and saved.
    expect(lifecycle.getSnapshot().travel).not.toBeNull();
    expect(lifecycle.isArriving()).toBe(false);
    expect(autosave).toHaveBeenCalledOnce();
    lifecycle.dismiss();
    lifecycle.dismiss();
    expect(autosave).toHaveBeenCalledOnce();
    await settle(session);
    const saved = JSON.parse(memory.records(DATABASE).a as string);
    expect(selectPlayerEntity(saved.world).location.systemId).toBe(2);
    expect(session.getSnapshot().slots?.[0]?.state).toBe('saved');
    lifecycle.dispose();
  });

  it('never autosaves a cancelled arrival', async () => {
    const { session, store, start } = setup();
    await start();
    const autosave = vi.fn(() => void session.autosave());
    const lifecycle = travel(store, autosave);
    lifecycle.depart();
    await vi.waitFor(() => expect(lifecycle.getSnapshot().phase).toBe('arriving'));
    lifecycle.onViewError(new Error('view failed'), 2);
    lifecycle.dismiss();
    lifecycle.dispose();
    expect(autosave).not.toHaveBeenCalled();
  });

  it('skips a save while travel or vessel preparation blocks saving', async () => {
    let blocked = true;
    const { memory, session, start } = setup(claimingPolicy, () => blocked);
    await start();
    await session.autosave();
    expect(memory.records(DATABASE)).toEqual({});
    expect(session.getSnapshot().feedback).toBeNull();
    blocked = false;
    await session.autosave();
    expect(Object.keys(memory.records(DATABASE))).toEqual(['a']);
  });

  it('reports a failed write and keeps the game and the slot record', async () => {
    const { memory, store, session, start } = setup();
    await start();
    await session.autosave();
    const earlier = memory.records(DATABASE).a;
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    const world = store.getState().world;
    memory.failNext('readwrite');
    await session.autosave();
    // The warning is persistent and shown outside the save tools during play.
    expect(session.getSnapshot().warning).toMatch(/^Autosave failed: .*aborted.*keeps its earlier save\.$/);
    expect(memory.records(DATABASE).a).toBe(earlier);
    expect(store.getState().world).toBe(world);
    await session.autosave();
    expect(session.getSnapshot().warning).toBeNull();
    expect(memory.records(DATABASE).a).not.toBe(earlier);
  });

  it('captures the arrival world when called, even when the write waits its turn', async () => {
    const { memory, store, session, start } = setup();
    await start();
    const listing = session.refresh();
    const saving = session.autosave();
    const tick = store.getState().world!.tick;
    Array.from({ length: 3 }).forEach(() => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
    expect(store.getState().world!.tick).toBeGreaterThan(tick);
    await Promise.all([listing, saving]);
    expect(JSON.parse(memory.records(DATABASE).a as string).world.tick).toBe(tick);
  });

  it('waits behind a running operation instead of being dropped', async () => {
    const { memory, session, start } = setup();
    await start();
    const exporting = session.exportFile();
    const saving = session.autosave();
    await Promise.all([exporting, saving]);
    expect(session.getSnapshot().feedback).toEqual({ kind: 'success', message: 'Save file download started.' });
    expect(Object.keys(memory.records(DATABASE))).toEqual(['a']);
  });

  it('does nothing for a game without a slot or a policy that never autosaves', async () => {
    const write = vi.fn();
    const store = createAppStore(gameModule);
    store.getState().startGame('surveyor');
    const storage: SaveSlotStorage = { list: async () => [], read: async () => null, write, remove: vi.fn() };
    const make = (policy: typeof claimingPolicy) =>
      createSaveSession({ store, gameModule, storage, policy, isSaveBlocked: () => false, download: vi.fn() });
    await make(claimingPolicy).autosave();
    await make(parseSaveSlotPolicy(demoSaveSlots)).autosave();
    expect(write).not.toHaveBeenCalled();
  });
});

describe('session safety', () => {
  it('claims a fresh slot when a loaded campaign is restarted after death', async () => {
    const { memory, store, session } = setup();
    const ended = createAppStore(gameModule);
    ended.getState().startGame('surveyor');
    const dead = createSaveSnapshot(
      commitPlayerDurability(ended.getState().world!, { hull: 0, shields: 0 }),
      'surveyor',
      gameModule
    );
    memory.seed(DATABASE, 2, { a: JSON.stringify(dead) });
    await session.refresh();
    session.select('a');
    await session.play();
    expect(session.getSnapshot().currentSlotId).toBe('a');
    expect(store.getState().world?.status).toBe('player-destroyed');
    createTerminalIntents(
      store,
      store.getState().world!,
      store.getState().sessionRevision,
      session.startNewGame
    ).onRestart();
    await settle(session);
    expect(store.getState().world?.status).toBe('active');
    expect(session.getSnapshot().currentSlotId).toBe('b');
    await session.autosave();
    expect(memory.records(DATABASE).a).toBe(JSON.stringify(dead));
    expect(Object.keys(memory.records(DATABASE))).toEqual(['a', 'b']);
  });

  it('refuses a restart when every slot is full, with visible feedback', async () => {
    const { memory, store, session } = setup();
    const ended = createAppStore(gameModule);
    ended.getState().startGame('surveyor');
    const dead = createSaveSnapshot(
      commitPlayerDurability(ended.getState().world!, { hull: 0, shields: 0 }),
      'surveyor',
      gameModule
    );
    memory.seed(DATABASE, 2, Object.fromEntries(claimingPolicy.slotIds.map(id => [id, JSON.stringify(dead)])));
    await session.refresh();
    session.select('a');
    await session.play();
    const world = store.getState().world;
    createTerminalIntents(store, world!, store.getState().sessionRevision, session.startNewGame).onRestart();
    await settle(session);
    expect(store.getState().world).toBe(world);
    expect(session.getSnapshot().feedback).toEqual({ kind: 'error', message: 'No free slot.' });
  });

  it('abandons a claim when the player leaves the screen that asked for it', async () => {
    const { store, session } = setup();
    createEntryStartIntent(store, store.getState().sessionRevision, session.startNewGame)('surveyor');
    session.abandonStart();
    await settle(session);
    expect(store.getState().screen).toBe('main-menu');
    expect(session.getSnapshot().currentSlotId).toBeNull();
  });

  it('starts without a slot and warns persistently when storage cannot be listed', async () => {
    const store = createAppStore(gameModule);
    const storage: SaveSlotStorage = {
      list: () => Promise.reject(new Error('storage offline')),
      read: vi.fn(),
      write: vi.fn(),
      remove: vi.fn(),
    };
    const session = createSaveSession({
      store,
      gameModule,
      storage,
      policy: claimingPolicy,
      isSaveBlocked: () => false,
      download: vi.fn(),
    });
    createEntryStartIntent(store, store.getState().sessionRevision, session.startNewGame)('surveyor');
    await settle(session);
    expect(store.getState().screen).toBe('game');
    expect(session.getSnapshot().currentSlotId).toBeNull();
    expect(session.getSnapshot().warning).toContain('will not be saved: storage offline');
  });

  it('shortens a long caption instead of calling a loadable save unreadable', async () => {
    const { memory, session } = setup({ ...claimingPolicy, caption: () => 'N'.repeat(300) });
    memory.seed(DATABASE, 2, { a: snapshotJson() });
    await session.refresh();
    const [slot] = session.getSnapshot().slots!;
    expect(slot?.state).toBe('saved');
    expect(slot?.caption).toHaveLength(200);
    expect(slot?.caption?.endsWith('…')).toBe(true);
  });

  it('clears a deleted selection even when the slot list cannot be refreshed', async () => {
    const store = createAppStore(gameModule);
    let listCalls = 0;
    const storage: SaveSlotStorage = {
      list: async () => {
        listCalls += 1;
        if (listCalls > 1) throw new Error('list failed');
        return [
          { id: 'a', kind: 'stored', json: snapshotJson() },
          ...claimingPolicy.slotIds.slice(1).map(id => ({ id, kind: 'empty' as const })),
        ];
      },
      read: vi.fn(),
      write: vi.fn(),
      remove: vi.fn(async () => {}),
    };
    const session = createSaveSession({
      store,
      gameModule,
      storage,
      policy: claimingPolicy,
      isSaveBlocked: () => false,
      download: vi.fn(),
    });
    await session.refresh();
    session.select('a');
    await session.remove('a');
    expect(session.getSnapshot().selectedSlotId).toBeNull();
    expect(session.getSnapshot().feedback?.message).toBe('Deleted saved game 1. The slot list could not be refreshed.');
    await session.play();
    expect(session.getSnapshot().feedback).toEqual({ kind: 'error', message: 'Select a saved game first.' });
    expect(storage.read).not.toHaveBeenCalled();
  });
});

describe('module policies', () => {
  it('refuses a manual save when the policy has none', async () => {
    const { memory, session, start } = setup();
    await start();
    expect(session.manualSaveAllowed).toBe(false);
    await session.save('a');
    expect(session.getSnapshot().feedback).toEqual({ kind: 'error', message: 'This game saves automatically.' });
    expect(memory.records(DATABASE)).toEqual({});
  });

  it('demo: three slots saved on request, no claim on start and no autosave', async () => {
    const { memory, store, session, start } = setup(demoSaveSlots);
    await start();
    expect(store.getState().screen).toBe('game');
    expect(session.getSnapshot().currentSlotId).toBeNull();
    await session.save('slot-2');
    await session.autosave();
    expect(Object.keys(memory.records(DATABASE))).toEqual(['slot-2']);
    expect(session.getSnapshot().slots?.map(slot => slot.caption)).toEqual([null, 'Start survey flight, tick 0', null]);
    expect(session.getSnapshot().currentSlotId).toBe('slot-2');
    expect(session.getSnapshot().feedback).toEqual({ kind: 'success', message: 'Saved to slot 2.' });
  });

  it('without a policy keeps the single browser slot and manual save', async () => {
    const { memory, store, session, start } = setup(null);
    await start();
    expect(session.getSnapshot().currentSlotId).toBe('active');
    await session.save('active');
    expect(Object.keys(memory.records(DATABASE))).toEqual(['active']);
    expect(session.getSnapshot().feedback).toEqual({ kind: 'success', message: 'Saved to this browser.' });
    const reopened = setup(null);
    await reopened.session.load('active');
    expect(reopened.session.getSnapshot().feedback).toEqual({
      kind: 'success',
      message: 'No browser save found for this game.',
    });
    store.getState().returnToMenu();
    await session.load('active');
    expect(store.getState().screen).toBe('game');
    expect(session.getSnapshot().feedback).toEqual({ kind: 'success', message: 'Loaded browser save.' });
  });

  it('refuses save and export while travel or vessel preparation is pending', async () => {
    const { memory, session, downloads, start } = setup(null, () => true);
    await start();
    await session.save('active');
    expect(session.getSnapshot().feedback).toEqual({ kind: 'error', message: SAVE_BLOCKED_MESSAGE });
    await session.exportFile();
    expect(session.getSnapshot().feedback).toEqual({ kind: 'error', message: SAVE_BLOCKED_MESSAGE });
    expect(downloads).toEqual([]);
    expect(memory.records(DATABASE)).toEqual({});
  });

  it('rejects malformed policies at the module boundary', () => {
    const base = { ...demoSaveSlots };
    expect(() => parseSaveSlotPolicy({ ...base, slotIds: [] })).toThrow();
    expect(() => parseSaveSlotPolicy({ ...base, slotIds: ['a', 'a'] })).toThrow('distinct');
    expect(() => parseSaveSlotPolicy({ ...base, slotIds: ['Bad Id'] })).toThrow();
    expect(() => parseSaveSlotPolicy({ ...base, caption: 'text' })).toThrow('caption');
    expect(() => parseSaveSlotPolicy({ ...base, autosave: 'always' })).toThrow();
    expect(() => parseSaveSlotPolicy({ ...base, extra: true })).toThrow();
  });
});
