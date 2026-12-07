/** Drive the hook's effect lifetimes with the same isolated React approach
 * as the panel composition tests. Fake elapsed time and display frames are
 * independent so the test can distinguish authored advances from drawing. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePresentationClock } from './use-presentation-clock';

type Cleanup = () => void;
const hooks = vi.hoisted(() => ({
  sample: { key: undefined as unknown, fraction: 0 },
  focused: true,
  lastAdvanceAt: { current: 0 },
  cursor: 0,
  pending: [] as (() => void)[],
  effects: [] as { dependencies: readonly unknown[]; cleanup: Cleanup | void }[],
}));
vi.mock('react', async importOriginal => ({
  ...(await importOriginal<typeof import('react')>()),
  useRef: () => hooks.lastAdvanceAt,
  useState: () => [
    hooks.sample,
    (next: { key: unknown; fraction: number } | ((previous: typeof hooks.sample) => typeof hooks.sample)) => {
      hooks.sample = typeof next === 'function' ? next(hooks.sample) : next;
    },
  ],
  useEffect: (effect: () => Cleanup | void, dependencies: readonly unknown[]) => {
    const index = hooks.cursor++;
    const previous = hooks.effects[index];
    if (previous && dependencies.every((value, i) => Object.is(value, previous.dependencies[i]))) return;
    hooks.pending.push(() => {
      previous?.cleanup?.();
      hooks.effects[index] = { dependencies, cleanup: effect() };
    });
  },
}));

function unmount() {
  hooks.effects.forEach(effect => effect.cleanup?.());
  hooks.effects = [];
}

afterEach(() => {
  unmount();
  hooks.sample = { key: undefined, fraction: 0 };
  hooks.focused = true;
  hooks.lastAdvanceAt.current = 0;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function mount() {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
  const requests = new Map<number, FrameRequestCallback>();
  let nextRequest = 0;
  const cancelFrame = vi.fn((id: number) => requests.delete(id));
  vi.stubGlobal('window', {
    setInterval,
    clearInterval,
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      const id = ++nextRequest;
      requests.set(id, callback);
      return id;
    },
    cancelAnimationFrame: cancelFrame,
  });
  vi.stubGlobal('document', { visibilityState: 'visible', hasFocus: () => hooks.focused });
  const advance = vi.fn();
  function ClockSample({
    animating,
    enabled,
    key,
  }: {
    animating: boolean;
    enabled: boolean;
    key?: string | undefined;
  }) {
    // Use exact 100 ms intervals so fake-timer rounding cannot affect assertions.
    return usePresentationClock(enabled, 10, advance, key, animating);
  }
  const render = (animating = true, enabled = true, key?: string) => {
    hooks.cursor = 0;
    hooks.pending = [];
    const fraction = ClockSample({ animating, enabled, key });
    hooks.pending.forEach(effect => effect());
    return fraction;
  };
  const elapse = (ms: number) => vi.advanceTimersByTime(ms);
  const draw = () => {
    const frame = [...requests.values()];
    requests.clear();
    frame.forEach(callback => callback(performance.now()));
  };
  return { advance, render, elapse, draw, requests, cancelFrame };
}

describe('BM1 presentation clock', () => {
  it('blends between interval advances and resets the fraction on every authored frame', () => {
    const clock = mount();
    expect(clock.render()).toBe(0);
    clock.elapse(25);
    clock.draw();
    expect(clock.render()).toBe(0.25);
    clock.elapse(50);
    clock.draw();
    expect(clock.render()).toBe(0.75);
    expect(clock.advance).toHaveBeenCalledTimes(0);

    clock.elapse(25);
    expect(clock.advance).toHaveBeenCalledTimes(1);
    expect(clock.render()).toBe(0);
    clock.elapse(50);
    clock.draw();
    expect(clock.render()).toBe(0.5);
    clock.elapse(50);
    expect(clock.advance).toHaveBeenCalledTimes(2);
    expect(clock.render()).toBe(0);
  });

  it('keeps the enabled authored interval when smoothing stops and cancels its display request', () => {
    const clock = mount();
    expect(clock.render(false)).toBe(0);
    expect(clock.requests.size).toBe(0);
    clock.elapse(100);
    expect(clock.advance).toHaveBeenCalledTimes(1);
    clock.render();
    clock.elapse(50);
    clock.draw();
    expect(clock.render()).toBe(0.5);

    const [pending] = clock.requests.keys();
    expect(clock.render(false)).toBe(0);
    expect(clock.cancelFrame).toHaveBeenCalledExactlyOnceWith(pending);
    expect(clock.requests.size).toBe(0);
    clock.elapse(50);
    expect(clock.advance).toHaveBeenCalledTimes(2);
    expect(clock.render(false)).toBe(0);
  });

  it('never draws a replacement attachment with its predecessor progress', () => {
    const clock = mount();
    clock.render(true, true, 'first');
    clock.elapse(70);
    clock.draw();
    expect(clock.render(true, true, 'first')).toBe(0.7);
    // The new key restarts the cadence; its first render is already at zero.
    expect(clock.render(true, true, 'second')).toBe(0);
    clock.elapse(30);
    expect(clock.advance).toHaveBeenCalledTimes(0);
    clock.draw();
    expect(clock.render(true, true, 'second')).toBe(0.3);
  });

  it('freezes display progress while unfocused and republishes no unchanged sample', () => {
    const clock = mount();
    clock.render();
    clock.elapse(30);
    clock.draw();
    expect(clock.render()).toBe(0.3);
    hooks.focused = false;
    clock.elapse(50);
    clock.draw();
    expect(clock.render()).toBeCloseTo(0.3);
    const frozen = hooks.sample;
    clock.elapse(16);
    clock.draw();
    expect(hooks.sample).toBe(frozen);
    // The interval withholds the authored frame while unfocused, too.
    clock.elapse(30);
    expect(clock.advance).toHaveBeenCalledTimes(0);
    clock.draw();
    hooks.focused = true;
    clock.draw();
    expect(clock.render()).toBeCloseTo(0.3);
  });

  it('does not re-render a settled panel on authored ticks', () => {
    const clock = mount();
    clock.render(false);
    const settled = hooks.sample;
    clock.elapse(300);
    expect(clock.advance).toHaveBeenCalledTimes(3);
    expect(hooks.sample).toBe(settled);
  });

  it('cancels both schedules on unmount', () => {
    const clock = mount();
    clock.render();
    clock.elapse(50);
    clock.draw();
    const [pending] = clock.requests.keys();
    unmount();
    expect(clock.cancelFrame).toHaveBeenCalledExactlyOnceWith(pending);
    expect(clock.requests.size).toBe(0);
    clock.elapse(200);
    expect(clock.advance).toHaveBeenCalledTimes(0);
  });
});
