import { describe, expect, it, vi } from 'vitest';
import type { SaveSlotStorage } from '@engine/platform/browser/indexeddb-save-slot';
import { captureSave } from '../features/saves/saves';
import published from '../public/game/module.json';
import { createGameStore } from '../shell/game-store';
import { RELEASED_INPUT } from '../shell/input/flight-controls';
import { GameContentSchema } from '../world/content-schema';
import { createNewGame } from '../world/game-state';

const content = GameContentSchema.parse(published);
const slot = (json: string | null = null): SaveSlotStorage => ({
  read: vi.fn(async () => json),
  write: vi.fn(async () => {}),
});
const ticks = (tick: () => void, count: number): void => {
  Array.from({ length: count }).forEach(tick);
};

describe('session store actions', () => {
  it('distinguishes trades after capture from clock ticks during a pending save', async () => {
    const storage = slot();
    const store = createGameStore(content, storage);
    const actions = store.getState();
    actions.startNewGame();
    const pending = actions.save();
    actions.buy(1);
    await pending;
    expect(JSON.parse(vi.mocked(storage.write).mock.calls[0]![0]).state.cargo).toBe(0);
    expect(store.getState().game?.cargo).toBe(1);
    expect(store.getState().saveStatus).toBe('idle');
    expect(store.getState().saveMessage).toContain('unsaved changes');
    const next = actions.save();
    actions.tick();
    actions.sell(2);
    await next;
    expect(store.getState().saveStatus).toBe('saved');
    expect(JSON.parse(vi.mocked(storage.write).mock.calls[1]![0]).state.cargo).toBe(1);
  });

  it('starts docked, delegates trade and interaction, and samples the same state every sixth tick', () => {
    const store = createGameStore(content, slot());
    const actions = store.getState();
    expect(actions.game).toBeNull();
    actions.startNewGame();
    actions.buy(2);
    expect(store.getState().game).toMatchObject({
      cargo: 2,
      credits: content.start.credits - content.systems[0]!.stations[0]!.buyPrice * 2,
    });
    actions.sell('all');
    expect(store.getState().game!.cargo).toBe(0);
    actions.interact();
    expect(store.getState().game!.travel.mode).toBe('manoeuvre');
    const displayed = store.getState().displayedGame;
    actions.setHeld('keyboard', 'throttleUp', true);
    ticks(actions.tick, 5);
    expect(store.getState().game!.ship.throttle).toBeGreaterThan(0);
    expect(store.getState().displayedGame).toBe(displayed);
    actions.tick();
    expect(store.getState().displayedGame).toBe(store.getState().game);
    actions.toggleCruise();
    expect(store.getState().game!.travel.mode).toBe('cruise');
    expect(store.getState().displayedGame).toBe(store.getState().game);
  });

  it('keeps state on refusal, clears messages after four active seconds, and clears on success', () => {
    const store = createGameStore(content, slot());
    const actions = store.getState();
    actions.startNewGame();
    const original = store.getState().game;
    actions.toggleCruise();
    expect(store.getState().refusal).toContain('unavailable');
    expect(store.getState().game).toBe(original);
    ticks(actions.tick, 239);
    expect(store.getState().refusal).not.toBeNull();
    actions.tick();
    expect(store.getState().refusal).toBeNull();
    actions.buy(-1);
    expect(store.getState().refusal).not.toBeNull();
    actions.interact();
    expect(store.getState().refusal).toBeNull();
    actions.interact();
    expect(store.getState().refusal).toBe('Select a station or port first.');
  });

  it('buy max respects both available credits and cargo capacity, including free commodities', () => {
    const limitedContent = { ...content, start: { ...content.start, credits: 45 } };
    const limited = createGameStore(limitedContent, slot());
    limited.getState().startNewGame();
    limited.getState().buy('max');
    expect(limited.getState().game!.cargo).toBe(Math.floor(45 / content.systems[0]!.stations[0]!.buyPrice));
    const freeContent = {
      ...content,
      systems: content.systems.map(system => ({
        ...system,
        stations: system.stations.map(station => ({ ...station, buyPrice: 0, sellPrice: 0 })),
      })),
    };
    const free = createGameStore(freeContent, slot());
    free.getState().startNewGame();
    free.getState().buy('max');
    expect(free.getState().game!.cargo).toBe(content.ship.cargoCapacity);
    free.getState().buy('max');
    expect(free.getState().refusal).not.toBeNull();
  });

  it('releases each input source on its own and clears all transient fields on a new session', () => {
    const store = createGameStore(content, slot());
    const actions = store.getState();
    actions.startNewGame();
    actions.toggleMouseSteering();
    actions.setCursorWorld({ x: 1, y: 2 });
    actions.setHeld('keyboard', 'throttleUp', true);
    actions.setHeld('touch', 'turnLeft', true);
    actions.releaseHeld('keyboard');
    expect(store.getState().held).toEqual({ ...RELEASED_INPUT, touch: { ...RELEASED_INPUT.touch, turnLeft: true } });
    actions.releaseHeld('touch');
    expect(store.getState().held).toEqual(RELEASED_INPUT);
    actions.setHeld('keyboard', 'turnRight', true);
    actions.select('anything');
    actions.toggleCruise();
    actions.startNewGame();
    expect(store.getState()).toMatchObject({
      game: createNewGame(content),
      selectedId: null,
      refusal: null,
      held: RELEASED_INPUT,
      mouseSteering: false,
      cursorWorld: null,
      saveStatus: 'idle',
      saveMessage: null,
    });
  });

  it('clears the old system selection and cursor on port arrival', () => {
    const store = createGameStore(content, slot());
    const actions = store.getState();
    const [first] = content.systems;
    const run = (count: number) => ticks(actions.tick, count);
    const engage = (id: string) => {
      actions.select(id);
      actions.interact();
    };
    // Fly the authored route to the chord port through the same actions the keys use.
    actions.startNewGame();
    actions.interact();
    actions.toggleCruise();
    run(360);
    engage(first!.rails[0]!.stationIds[0]!);
    run(2100 + 360);
    engage(first!.stations[1]!.id);
    actions.interact();
    actions.toggleCruise();
    run(360);
    engage(first!.rails[0]!.stationIds[5]!);
    run(2100 + 720);
    engage(first!.rails[1]!.stationIds[0]!);
    run(2100 + 360);
    engage(first!.port.id);
    expect(store.getState().game!.travel.mode).toBe('port-transit');
    run(content.portTransitSeconds * 60 - 1);
    actions.setCursorWorld({ x: 1, y: 2 });
    actions.tick();
    expect(store.getState()).toMatchObject({ selectedId: null, cursorWorld: null });
    expect(store.getState().game!.systemId).toBe(content.systems[1]!.id);
    expect(store.getState().displayedGame).toBe(store.getState().game);
  });
});

describe('entry and station persistence', () => {
  it('keeps Save pending across trading commands and prevents duplicate writes', async () => {
    let finishWrite!: () => void;
    const storage = slot();
    vi.mocked(storage.write).mockImplementation(
      () =>
        new Promise<void>(resolve => {
          finishWrite = resolve;
        })
    );
    const store = createGameStore(content, storage);
    store.getState().startNewGame();
    const saving = store.getState().save();
    store.getState().buy(1);
    expect(store.getState().saveStatus).toBe('saving');
    await store.getState().save();
    expect(storage.write).toHaveBeenCalledTimes(1);
    finishWrite();
    await saving;
    expect(store.getState().saveStatus).toBe('idle');
    expect(store.getState().saveMessage).toContain('unsaved changes');
  });
  it('finishes an earlier session write before starting a newer one', async () => {
    const finishers: (() => void)[] = [];
    const storage = slot();
    vi.mocked(storage.write).mockImplementation(
      () =>
        new Promise<void>(resolve => {
          finishers.push(resolve);
        })
    );
    const store = createGameStore(content, storage);
    store.getState().startNewGame();
    const first = store.getState().save();
    store.getState().startNewGame();
    store.getState().buy(1);
    const second = store.getState().save();
    await Promise.resolve();
    // The newer write waits in the queue until the older one settles.
    expect(storage.write).toHaveBeenCalledTimes(1);
    finishers[0]!();
    await first;
    await vi.waitFor(() => expect(storage.write).toHaveBeenCalledTimes(2));
    finishers[1]!();
    await second;
    expect(JSON.parse(vi.mocked(storage.write).mock.calls[1]![0]).state.cargo).toBe(1);
    expect(store.getState().saveStatus).toBe('saved');
  });

  it('freezes published games in development so aliases cannot mutate them', () => {
    const store = createGameStore(content, slot());
    store.getState().startNewGame();
    const game = store.getState().game!;
    expect(Object.isFrozen(game.ship.position)).toBe(true);
    store.getState().interact();
    store.getState().tick();
    expect(Object.isFrozen(store.getState().game!.ship)).toBe(true);
  });

  it('reports an empty slot and invalid JSON or incompatible saves without publishing a game', async () => {
    for (const json of [null, '{', JSON.stringify({ moduleId: 'other' })]) {
      const store = createGameStore(content, slot(json));
      await store.getState().inspectSave();
      expect(store.getState().slotStatus).toBe(json === null ? 'empty' : 'unavailable');
      await store.getState().continueGame();
      expect(store.getState().game).toBeNull();
      expect(store.getState().entryMessage).toBeTruthy();
      expect(store.getState().continuing).toBe(false);
    }
  });

  it('re-reads and validates Continue instead of using the inspected snapshot', async () => {
    const storage = slot();
    const initial = createNewGame(content);
    vi.mocked(storage.read)
      .mockResolvedValueOnce(JSON.stringify(captureSave(initial, content)))
      .mockResolvedValueOnce('{');
    const store = createGameStore(content, storage);
    await store.getState().inspectSave();
    expect(store.getState().slotStatus).toBe('ready');
    await store.getState().continueGame();
    expect(storage.read).toHaveBeenCalledTimes(2);
    expect(store.getState().game).toBeNull();
    expect(store.getState().entryMessage).toContain('Could not continue');
  });

  it('round-trips a station save and exposes save errors without changing the game', async () => {
    let json: string | null = null;
    const storage = {
      read: async () => json,
      write: vi.fn(async (value: string) => {
        json = value;
      }),
    };
    const store = createGameStore(content, storage);
    store.getState().startNewGame();
    store.getState().buy(2);
    await store.getState().save();
    expect(store.getState().saveStatus).toBe('saved');
    const restored = createGameStore(content, storage);
    await restored.getState().continueGame();
    expect(restored.getState().game).toEqual(store.getState().game);
    const game = store.getState().game;
    storage.write.mockRejectedValueOnce(new Error('Disk unavailable'));
    await store.getState().save();
    expect(store.getState().game).toBe(game);
    expect(store.getState().saveMessage).toContain('Disk unavailable');
    store.getState().interact();
    await store.getState().save();
    expect(store.getState().saveMessage).toContain('Dock');
    expect(storage.write).toHaveBeenCalledTimes(2);
  });

  it('handles read failures and ignores a late Continue after a new game', async () => {
    const failed = createGameStore(content, {
      read: async () => {
        throw new Error('Blocked');
      },
      write: async () => {},
    });
    await failed.getState().inspectSave();
    expect(failed.getState().entryMessage).toContain('Blocked');
    await failed.getState().continueGame();
    expect(failed.getState().game).toBeNull();
    let resolveRead!: (value: string) => void;
    const pending = new Promise<string>(resolve => {
      resolveRead = resolve;
    });
    const store = createGameStore(content, { read: () => pending, write: async () => {} });
    const continuing = store.getState().continueGame();
    store.getState().startNewGame();
    store.getState().buy(1);
    const current = store.getState().game;
    resolveRead(JSON.stringify(captureSave(createNewGame(content), content)));
    await continuing;
    expect(store.getState().game).toBe(current);
    expect(store.getState().continuing).toBe(false);
  });
});
