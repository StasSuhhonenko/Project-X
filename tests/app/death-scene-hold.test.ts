import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppStore, AppStoreState } from '../../src/app/app-store';
import { createDeathSceneHold } from '../../src/app/death-scene-hold';
import { DeathSceneHoldSchema } from '../../src/ui/module-client';

afterEach(() => vi.useRealTimers());

function fixture(duration: number, initiallyDead = false) {
  vi.useFakeTimers();
  let state = {
    screen: 'game',
    sessionRevision: 1,
    world: { status: initiallyDead ? 'player-destroyed' : 'active' },
  } as AppStoreState;
  const listeners = new Set<Parameters<AppStore['subscribe']>[0]>();
  const store = {
    getState: () => state,
    subscribe: (listener: Parameters<AppStore['subscribe']>[0]) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  } as AppStore;
  const hold = createDeathSceneHold(store, duration);
  const dispose = hold.activate();
  return {
    hold,
    dispose,
    publish: (next: Partial<AppStoreState>) => {
      const previous = state;
      state = { ...state, ...next };
      listeners.forEach(listener => listener(state, previous));
    },
    die: () => {
      const previous = state;
      state = { ...state, world: { ...state.world!, status: 'player-destroyed' } };
      listeners.forEach(listener => listener(state, previous));
    },
  };
}

describe('module-declared death scene hold', () => {
  it('retains the existing scene for exactly the declared duration', () => {
    const f = fixture(6000 / 13);
    f.die();
    expect(f.hold.getSnapshot()).toBe(true);
    vi.advanceTimersByTime(461);
    expect(f.hold.getSnapshot()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(f.hold.getSnapshot()).toBe(false);
    f.dispose();
  });
  it('switches immediately with the independent default and never replays a restored death', () => {
    const immediate = fixture(0);
    immediate.die();
    expect(immediate.hold.getSnapshot()).toBe(false);
    immediate.dispose();
    const restored = fixture(500, true);
    expect(restored.hold.getSnapshot()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    restored.dispose();
  });
  it.each(['replace', 'menu', 'unmount'])('cancels the timer on %s', operation => {
    const f = fixture(500);
    f.die();
    if (operation === 'replace') f.publish({ sessionRevision: 2 });
    if (operation === 'menu') f.publish({ screen: 'main-menu' });
    if (operation === 'unmount') f.dispose();
    expect(f.hold.getSnapshot()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    f.dispose();
  });
  it('validates the module input duration', () => {
    [NaN, Infinity, -1, 60001].forEach(value => expect(() => DeathSceneHoldSchema.parse(value)).toThrow());
  });
});
