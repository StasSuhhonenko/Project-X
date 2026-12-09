/** Operation ownership checks independent of React's rendering schedule. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import data from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import type { ScenePreparation } from '../../src/app/scene-preparation';
import { createTravelLifecycle } from '../../src/app/travel-lifecycle';
import { createGameModule } from '../../src/content/game-module';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { createTestScenes } from '../fixtures/spatial-presentation';

const prepare = vi.fn<ScenePreparation['prepare']>();
const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};
afterEach(() => {
  vi.resetAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup(departureDurationMs = 0, withAudio = false) {
  const game = createGameModule(withAudio ? { ...data, audio: { travel: 'assets/departure.wav' } } : data, rules);
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  store.getState().selectDestination({ destinationSystemId: 2 });
  const lifecycle = createTravelLifecycle(
    store,
    game,
    { departureDurationMs, hidePlayerDuringDeparture: true },
    vi.fn(),
    { ...createTestScenes(game, store), prepare }
  );
  return { store, lifecycle };
}

describe('scene travel ownership', () => {
  it('plays on accepted departure while preparation and the hold still own an unpaid world; never replays on arrival', async () => {
    vi.useFakeTimers();
    const play = vi.fn().mockResolvedValue(undefined),
      pause = vi.fn();
    vi.stubGlobal(
      'Audio',
      class {
        play = play;
        pause = pause;
      }
    );
    let finish!: () => void;
    prepare.mockImplementation(
      () =>
        new Promise(resolve => {
          finish = () => resolve(undefined);
        })
    );
    const { store, lifecycle } = setup((18 * 1000) / 13, true);
    const before = store.getState().world;
    lifecycle.depart();
    expect(play).toHaveBeenCalledTimes(1);
    expect(lifecycle.getSnapshot().phase).toBe('loading');
    expect(store.getState().world).toBe(before);
    await vi.advanceTimersByTimeAsync(2000);
    expect(store.getState().world).toBe(before);
    finish();
    await flush();
    expect(lifecycle.getSnapshot().phase).toBe('arriving');
    expect(play).toHaveBeenCalledTimes(1);
    lifecycle.onViewReady(2);
    lifecycle.dispose();
    expect(pause).toHaveBeenCalledTimes(1);
  });

  it('stops a failed preflight cue, plays a fresh retry and keeps refused intents silent', async () => {
    vi.useFakeTimers();
    const play = vi.fn().mockResolvedValue(undefined),
      pause = vi.fn();
    vi.stubGlobal(
      'Audio',
      class {
        play = play;
        pause = pause;
      }
    );
    prepare.mockRejectedValue(new Error('Offline'));
    const { store, lifecycle } = setup(2000, true);
    const before = store.getState().world;
    lifecycle.depart();
    await flush();
    expect(store.getState().world).toBe(before);
    expect(pause).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    lifecycle.depart();
    await flush();
    expect(play).toHaveBeenCalledTimes(2);
    expect(pause).toHaveBeenCalledTimes(2);
    store.getState().selectDestination({ destinationSystemId: null });
    lifecycle.depart();
    expect(play).toHaveBeenCalledTimes(2);
    lifecycle.dispose();
  });

  it('still commits and finishes travel when the departure audio device rejects playback', async () => {
    vi.stubGlobal(
      'Audio',
      class {
        play = vi.fn().mockRejectedValue(new Error('Device unavailable'));
        pause = vi.fn();
      }
    );
    prepare.mockResolvedValue(undefined);
    const { store, lifecycle } = setup(0, true);
    lifecycle.depart();
    await flush();
    lifecycle.onViewReady(2);
    expect(selectPlayerEntity(store.getState().world!).location.systemId).toBe(2);
    expect(lifecycle.getSnapshot().phase).toBe('ready');
    lifecycle.dispose();
  });

  it('keeps the world advancing during the departure and commits from the advanced world', async () => {
    let finish!: () => void;
    prepare.mockImplementation(
      () =>
        new Promise(resolve => {
          finish = () => resolve(undefined);
        })
    );
    const { store, lifecycle } = setup();
    const before = store.getState().world!;
    lifecycle.depart();
    expect(lifecycle.isDeparting()).toBe(true);
    expect(lifecycle.pausesWorld()).toBe(false);
    // The host frame loop keeps ticking while the departure artwork plays.
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    const departed = store.getState().world!;
    expect(departed.tick).toBe(before.tick + 2);
    finish();
    await flush();
    expect(lifecycle.getSnapshot().phase).toBe('arriving');
    expect(lifecycle.isDeparting()).toBe(false);
    expect(lifecycle.pausesWorld()).toBe(true);
    expect(selectPlayerEntity(store.getState().world!).location.systemId).toBe(2);
    // A failed arrival restores the advanced departure world, not the stale one.
    lifecycle.onViewError(new Error('Device lost'), 2);
    expect(store.getState().world).toBe(departed);
    lifecycle.dispose();
  });

  it('cancels an unpaid departure when its session is replaced mid-warp', async () => {
    let finish!: () => void;
    prepare.mockImplementation(
      () =>
        new Promise(resolve => {
          finish = () => resolve(undefined);
        })
    );
    const { store, lifecycle } = setup();
    lifecycle.depart();
    store.getState().startGame('surveyor');
    const replaced = store.getState().world;
    finish();
    await flush();
    expect(store.getState().world).toBe(replaced);
    expect(lifecycle.isBusy()).toBe(false);
    expect(lifecycle.getSnapshot().phase).toBe('ready');
    lifecycle.dispose();
  });

  it('retains the exact paid arrival until its destination view is ready, then permits local dismissal', async () => {
    prepare.mockResolvedValue(undefined);
    const { store, lifecycle } = setup();
    lifecycle.depart();
    expect(lifecycle.shouldHidePlayer()).toBe(true);
    await flush();
    const arrival = store.getState().world;
    expect(lifecycle.getSnapshot().phase).toBe('arriving');
    expect(lifecycle.shouldHidePlayer()).toBe(false);
    lifecycle.onViewReady(1);
    lifecycle.dismiss();
    expect(() => store.getState().captureSaveSnapshot()).toThrow('Travel must finish');
    expect(lifecycle.getSnapshot().travel).not.toBeNull();
    lifecycle.onViewReady(2);
    expect(() => store.getState().captureSaveSnapshot()).not.toThrow();
    lifecycle.dismiss();
    expect(lifecycle.isBusy()).toBe(false);
    expect(store.getState().world).toBe(arrival);
    lifecycle.dispose();
  });

  it.each(['dispose', 'view-error'] as const)(
    'rolls back the complete paid arrival on %s and releases its save lock',
    async failure => {
      prepare.mockResolvedValue(undefined);
      const { store, lifecycle } = setup();
      const before = store.getState().world;
      lifecycle.depart();
      await flush();
      expect(store.getState().world).not.toBe(before);
      if (failure === 'dispose') lifecycle.dispose();
      if (failure === 'view-error') lifecycle.onViewError(new Error('Device lost'), 2);
      expect(store.getState().world).toBe(before);
      expect(lifecycle.getSnapshot().phase).toBe('ready');
      expect(lifecycle.getSnapshot().travel).toBeNull();
      expect(() => store.getState().captureSaveSnapshot()).not.toThrow();
      lifecycle.dispose();
    }
  );

  it('invalidates a pending preflight across effect disposal/reactivation without paying or retaining a timer', async () => {
    vi.useFakeTimers();
    let finish!: () => void;
    prepare.mockImplementation(
      () =>
        new Promise(resolve => {
          finish = () => resolve(undefined);
        })
    );
    const { store, lifecycle } = setup();
    const before = store.getState().world;
    lifecycle.depart();
    lifecycle.dispose();
    lifecycle.activate();
    finish();
    await flush();
    expect(store.getState().world).toBe(before);
    expect(lifecycle.isBusy()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    lifecycle.dispose();
  });

  it('reports each repeated preload failure and allows a successful retry', async () => {
    prepare.mockRejectedValue(new Error('Offline'));
    const { store, lifecycle } = setup();
    const before = store.getState().world;
    lifecycle.depart();
    await flush();
    lifecycle.depart();
    await flush();
    expect(lifecycle.getSnapshot()).toMatchObject({ errorKind: 'assets', errorRevision: 2, phase: 'ready' });
    expect(store.getState().world).toBe(before);
    prepare.mockResolvedValue(undefined);
    lifecycle.depart();
    await flush();
    lifecycle.onViewReady(2);
    expect(selectPlayerEntity(store.getState().world!).location.systemId).toBe(2);
    expect(lifecycle.getSnapshot().error).toBeNull();
    lifecycle.dispose();
  });
});
