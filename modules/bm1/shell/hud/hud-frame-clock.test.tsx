/** HudFrameClock with the real presentation clock. React hooks are replaced by
 * a cursor-based harness (as in the clock's own test) so effects, the 13 Hz
 * interval and display frames run under fake time without a DOM. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHudController } from './hud-controller';
import { HudFrameClock } from './hud-frame-clock';

type Cleanup = () => void;
const same = (a: readonly unknown[], b: readonly unknown[]) => a.every((value, i) => Object.is(value, b[i]));
const hooks = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  pending: [] as (() => void)[],
  effects: [] as ({ dependencies: readonly unknown[]; cleanup: Cleanup | void } | undefined)[],
}));
vi.mock('react', async importOriginal => ({
  ...(await importOriginal<typeof import('react')>()),
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? initial() : initial;
    return [
      hooks.slots[index],
      (next: unknown) => {
        hooks.slots[index] = typeof next === 'function' ? next(hooks.slots[index]) : next;
      },
    ];
  },
  useRef: (initial: unknown) => (hooks.slots[hooks.cursor++] ??= { current: initial }),
  useCallback: (callback: unknown, dependencies: readonly unknown[]) => {
    const index = hooks.cursor++;
    const prior = hooks.slots[index] as { callback: unknown; dependencies: readonly unknown[] } | undefined;
    if (prior && same(dependencies, prior.dependencies)) return prior.callback;
    hooks.slots[index] = { callback, dependencies };
    return callback;
  },
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
  useEffect: (effect: () => Cleanup | void, dependencies: readonly unknown[]) => {
    const index = hooks.cursor++;
    const prior = hooks.effects[index];
    if (prior && same(dependencies, prior.dependencies)) return;
    hooks.pending.push(() => {
      prior?.cleanup?.();
      hooks.effects[index] = { dependencies, cleanup: effect() };
    });
  },
}));

afterEach(() => {
  hooks.effects.forEach(effect => effect?.cleanup?.());
  hooks.effects = [];
  hooks.slots = [];
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function mount() {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
  const requests = new Map<number, FrameRequestCallback>();
  let nextRequest = 0;
  vi.stubGlobal('window', {
    setInterval,
    clearInterval,
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      requests.set(++nextRequest, callback);
      return nextRequest;
    },
    cancelAnimationFrame: (id: number) => requests.delete(id),
  });
  vi.stubGlobal('document', { visibilityState: 'visible', hasFocus: () => true });
  const controller = createHudController();
  // The source rollover opens the menu: each authored frame moves 20 px up.
  controller.activate('rollover');
  const render = (advance: () => void, enabled = true) => {
    hooks.cursor = 0;
    hooks.pending = [];
    // 10 frames per second keeps the 100 ms intervals exact under fake time.
    const drawn = HudFrameClock({ enabled, framesPerSecond: 10, advance, controller, children: y => y });
    hooks.pending.forEach(effect => effect());
    return drawn as number;
  };
  const draw = () => {
    const frame = [...requests.values()];
    requests.clear();
    frame.forEach(callback => callback(performance.now()));
  };
  return { controller, render, draw, elapse: (ms: number) => vi.advanceTimersByTime(ms) };
}

describe('HUD frame clock', () => {
  it('keeps the interval and the blend when the advance callback changes mid-slide', () => {
    const hud = mount();
    const first = vi.fn(() => hud.controller.advance());
    const second = vi.fn(() => hud.controller.advance());
    expect(hud.render(first)).toBe(416.6);
    hud.elapse(100);
    expect(hud.render(first)).toBe(416.6);
    hud.elapse(50);
    hud.draw();
    expect(hud.render(first)).toBeCloseTo(406.6);
    // A changed input gate gives a new callback; the slide keeps its progress.
    expect(hud.render(second)).toBeCloseTo(406.6);
    hud.elapse(20);
    hud.draw();
    expect(hud.render(second)).toBeCloseTo(402.6);
    // The original cadence holds, and the latest callback runs the frame.
    hud.elapse(30);
    expect(first).toHaveBeenCalledOnce();
    expect(second).toHaveBeenCalledOnce();
    expect(hud.render(second)).toBeCloseTo(396.6);
  });

  it('collapses a pending blend while disabled so a resumed HUD does not replay it', () => {
    const hud = mount();
    const advance = () => hud.controller.advance();
    hud.render(advance);
    hud.elapse(100);
    hud.render(advance);
    hud.elapse(50);
    hud.draw();
    expect(hud.render(advance)).toBeCloseTo(406.6);
    hud.render(advance, false);
    expect(hud.render(advance, false)).toBeCloseTo(396.6);
    expect(hud.render(advance)).toBeCloseTo(396.6);
    // Resumed authored frames blend again from the committed position.
    hud.elapse(100);
    hud.render(advance);
    hud.elapse(50);
    hud.draw();
    expect(hud.render(advance)).toBeCloseTo(386.6);
  });
});
