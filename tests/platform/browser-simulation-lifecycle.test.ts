/** Browser lifecycle tests use event fakes; no DOM renderer is required. */
import { describe, expect, it, vi } from 'vitest';
import { createBrowserSimulationLifecycle } from '../../src/platform/browser/browser-simulation-lifecycle';
import { createKeyboardControls } from '../../src/platform/keyboard/keyboard-controls';
import type { FixedStepLoop } from '../../src/simulation/fixed-step-loop';

class LifecycleTarget {
  hasFocus = () => true;
  visibilityState: DocumentVisibilityState = 'visible';
  private readonly listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();

  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    const listeners = this.listeners.get(type) ?? new Set<EventListenerOrEventListenerObject>();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: string): void {
    this.listeners.get(type)?.forEach(listener => {
      if (typeof listener === 'function') {
        listener(new Event(type));
        return;
      }
      listener.handleEvent(new Event(type));
    });
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

function createLoopSpy() {
  return {
    start: vi.fn<() => void>(),
    suspend: vi.fn<() => void>(),
    resume: vi.fn<() => void>(),
    stop: vi.fn<() => void>(),
  } satisfies FixedStepLoop;
}

describe('createBrowserSimulationLifecycle', () => {
  it('waits for focus when starting in an already blurred visible window', () => {
    const target = new LifecycleTarget();
    target.hasFocus = () => false;
    const loop = createLoopSpy();
    const lifecycle = createBrowserSimulationLifecycle({
      framesPerSecond: 60,
      update: vi.fn(),
      loop,
      windowTarget: target as unknown as Window,
      documentTarget: target as unknown as Document,
    });
    lifecycle.start();
    expect(loop.suspend).toHaveBeenCalledOnce();
    target.dispatch('visibilitychange');
    expect(loop.resume).not.toHaveBeenCalled();
    target.dispatch('focus');
    expect(loop.resume).toHaveBeenCalledOnce();
    lifecycle.stop();
  });
  it('releases native listeners before reporting an actual scheduled frame failure', () => {
    const windowTarget = new LifecycleTarget();
    const documentTarget = new LifecycleTarget();
    let callback: FrameRequestCallback | null = null;
    const browser = Object.assign(windowTarget, {
      requestAnimationFrame: vi.fn((next: FrameRequestCallback) => {
        callback = next;
        return 1;
      }),
      cancelAnimationFrame: vi.fn(),
    });
    const onError = vi.fn(() => {
      expect(windowTarget.listenerCount('blur')).toBe(0);
      expect(documentTarget.listenerCount('visibilitychange')).toBe(0);
    });
    const lifecycle = createBrowserSimulationLifecycle({
      framesPerSecond: 13,
      update: () => {
        throw new Error('Rejected tick');
      },
      onError,
      windowTarget: browser as unknown as Window,
      documentTarget: documentTarget as unknown as Document,
    });
    const fire = (time: number) => {
      if (!callback) throw new Error('No browser frame');
      const current = callback;
      callback = null;
      current(time);
    };
    lifecycle.start();
    fire(0);
    fire(100);
    expect(onError).toHaveBeenCalledOnce();
    expect(callback).toBeNull();
    windowTarget.dispatch('focus');
    expect(callback).toBeNull();
    lifecycle.stop();
  });
  it('clears held flight input on visibility suspension without requiring window blur', () => {
    const windowTarget = new EventTarget();
    const documentTarget = new LifecycleTarget();
    const keyboard = createKeyboardControls(windowTarget as Window);
    const loop = createLoopSpy();
    const lifecycle = createBrowserSimulationLifecycle({
      framesPerSecond: 13,
      update: vi.fn(),
      windowTarget: windowTarget as Window,
      documentTarget: documentTarget as unknown as Document,
      loop,
      resetPresentation: keyboard.reset,
    });
    lifecycle.start();
    windowTarget.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { code: 'Space' }));
    expect(keyboard.sample().firePrimary).toBe(true);
    documentTarget.visibilityState = 'hidden';
    documentTarget.dispatch('visibilitychange');
    expect(loop.suspend).toHaveBeenCalledOnce();
    expect(keyboard.sample().firePrimary).toBe(false);
    documentTarget.visibilityState = 'visible';
    documentTarget.dispatch('visibilitychange');
    expect(loop.resume).toHaveBeenCalledOnce();
    expect(keyboard.sample().firePrimary).toBe(false);
    windowTarget.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { code: 'Space' }));
    expect(keyboard.sample().firePrimary).toBe(true);
    lifecycle.stop();
    keyboard.dispose();
  });
  it('suspends for blur and hidden pages, then resumes only when both clear', () => {
    const windowTarget = new LifecycleTarget();
    const documentTarget = new LifecycleTarget();
    const loop = createLoopSpy();
    const resetPresentation = vi.fn();
    const lifecycle = createBrowserSimulationLifecycle({
      framesPerSecond: 13,
      update: vi.fn(),
      windowTarget: windowTarget as unknown as Window,
      documentTarget: documentTarget as unknown as Document,
      loop,
      resetPresentation,
    });

    lifecycle.start();
    windowTarget.dispatch('blur');
    documentTarget.visibilityState = 'hidden';
    documentTarget.dispatch('visibilitychange');
    windowTarget.dispatch('focus');
    expect(loop.resume).not.toHaveBeenCalled();

    documentTarget.visibilityState = 'visible';
    documentTarget.dispatch('visibilitychange');
    // Adding a second suspension reason does not redundantly transition the
    // underlying loop, but it still prevents the intervening focus from resume.
    expect(loop.suspend).toHaveBeenCalledTimes(1);
    expect(loop.resume).toHaveBeenCalledTimes(1);
    expect(resetPresentation).toHaveBeenCalledTimes(2);
  });

  it('is idempotent and removes every listener when stopped', () => {
    const windowTarget = new LifecycleTarget();
    const documentTarget = new LifecycleTarget();
    const loop = createLoopSpy();
    const lifecycle = createBrowserSimulationLifecycle({
      framesPerSecond: 13,
      update: vi.fn(),
      windowTarget: windowTarget as unknown as Window,
      documentTarget: documentTarget as unknown as Document,
      loop,
    });

    lifecycle.start();
    lifecycle.start();
    expect(windowTarget.listenerCount('blur')).toBe(1);
    expect(windowTarget.listenerCount('focus')).toBe(1);
    expect(documentTarget.listenerCount('visibilitychange')).toBe(1);
    expect(loop.start).toHaveBeenCalledTimes(1);

    lifecycle.stop();
    lifecycle.stop();
    expect(windowTarget.listenerCount('blur')).toBe(0);
    expect(windowTarget.listenerCount('focus')).toBe(0);
    expect(documentTarget.listenerCount('visibilitychange')).toBe(0);
    expect(loop.stop).toHaveBeenCalledTimes(1);
  });
});
