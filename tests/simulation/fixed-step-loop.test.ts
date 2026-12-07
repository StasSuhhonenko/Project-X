/** Behavioral tests for fixed-step timing and hard lifecycle boundaries. */
import { describe, expect, it, vi } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import type { FrameScheduler } from '../../src/simulation/contracts/frame-scheduler';
import { createFixedStepLoop } from '../../src/simulation/fixed-step-loop';
import type { WorldState } from '../../src/simulation/model/world-state';

class ManualFrameScheduler implements FrameScheduler {
  private nextId = 1;
  private readonly callbacks = new Map<number, (timeMs: number) => void>();
  private readonly cancelled = new Map<number, (timeMs: number) => void>();

  requestFrame(callback: (timeMs: number) => void): number {
    const id = this.nextId;
    this.nextId += 1;
    this.callbacks.set(id, callback);
    return id;
  }

  cancelFrame(frameId: number): void {
    const callback = this.callbacks.get(frameId);
    if (callback) this.cancelled.set(frameId, callback);
    this.callbacks.delete(frameId);
  }

  deliverCancelled(frameId: number, timeMs: number): void {
    const callback = this.cancelled.get(frameId);
    if (!callback) throw new Error(`Frame ${frameId} was not cancelled.`);
    callback(timeMs);
  }

  fireNext(timeMs: number): void {
    const entry = this.callbacks.entries().next().value as [number, (timeMs: number) => void] | undefined;
    if (!entry) throw new Error('No scheduled frame is available.');
    this.callbacks.delete(entry[0]);
    entry[1](timeMs);
  }

  get pendingCount(): number {
    return this.callbacks.size;
  }
}

describe('createFixedStepLoop', () => {
  it.each([
    ['update', 'suspend', 'resume'],
    ['update', 'stop', 'start'],
    ['render', 'suspend', 'resume'],
    ['render', 'stop', 'start'],
  ] as const)('restarts from %s via %s/%s with one request and a fresh clock', (callback, pause, restart) => {
    const scheduler = new ManualFrameScheduler();
    const restartOnce = vi.fn(() => {
      loop[pause]();
      loop[restart]();
    });
    const update = vi.fn(() => {
      if (callback === 'update' && !restartOnce.mock.calls.length) restartOnce();
    });
    const render = vi.fn(() => {
      if (callback === 'render' && !restartOnce.mock.calls.length) restartOnce();
    });
    const loop = createFixedStepLoop(10, update, scheduler, render);
    loop.start();
    scheduler.fireNext(0);
    if (callback === 'update') {
      scheduler.fireNext(100);
      expect(render).toHaveBeenCalledTimes(1);
    }
    expect(scheduler.pendingCount).toBe(1);
    update.mockClear();
    scheduler.fireNext(1_000);
    scheduler.fireNext(1_099);
    expect(update).not.toHaveBeenCalled();
    scheduler.fireNext(1_100);
    expect(update).toHaveBeenCalledOnce();
    loop.stop();
    expect(scheduler.pendingCount).toBe(0);
  });

  it.each(['update', 'render'] as const)(
    'stops on a failed %s before notifying recovery and permits an explicit restart',
    failure => {
      const scheduler = new ManualFrameScheduler();
      const error = new Error('Frame failed');
      const fail = vi.fn(() => {
        throw error;
      });
      const onError = vi.fn(() => expect(scheduler.pendingCount).toBe(0));
      const loop = createFixedStepLoop(
        13,
        failure === 'update' ? fail : vi.fn(),
        scheduler,
        failure === 'render' ? fail : undefined,
        onError
      );
      loop.start();
      scheduler.fireNext(0);
      if (failure === 'update') scheduler.fireNext(100);
      expect(onError).toHaveBeenCalledExactlyOnceWith(error);
      loop.resume();
      expect(scheduler.pendingCount).toBe(0);
      loop.start();
      expect(scheduler.pendingCount).toBe(1);
      loop.stop();
    }
  );

  it('stops before rethrowing a frame failure when no recovery callback is supplied', () => {
    const scheduler = new ManualFrameScheduler();
    const loop = createFixedStepLoop(
      13,
      () => {
        throw new Error('Invalid rule output');
      },
      scheduler
    );
    loop.start();
    scheduler.fireNext(0);
    expect(() => scheduler.fireNext(100)).toThrow('Invalid rule output');
    expect(scheduler.pendingCount).toBe(0);
    loop.start();
    expect(scheduler.pendingCount).toBe(1);
    loop.stop();
  });
  it('advances at the configured authoritative rate', () => {
    const scheduler = new ManualFrameScheduler();
    const update = vi.fn();
    const loop = createFixedStepLoop(13, update, scheduler);

    loop.start();
    scheduler.fireNext(1_000);
    // A tiny margin avoids making the assertion depend on binary rounding of
    // the repeating 1000/13 millisecond duration.
    scheduler.fireNext(1_000 + 1_000 / 13 + 0.001);

    expect(update).toHaveBeenCalledTimes(1);
    expect(scheduler.pendingCount).toBe(1);
  });

  it('discards elapsed time across suspension instead of catching up', () => {
    const scheduler = new ManualFrameScheduler();
    const update = vi.fn();
    const loop = createFixedStepLoop(13, update, scheduler);

    loop.start();
    scheduler.fireNext(0);
    loop.suspend();
    expect(scheduler.pendingCount).toBe(0);

    loop.resume();
    scheduler.fireNext(60_000);
    expect(update).not.toHaveBeenCalled();

    scheduler.fireNext(60_000 + 1_000 / 13 + 0.001);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('does not schedule another frame when stop occurs during an update', () => {
    const scheduler = new ManualFrameScheduler();
    let loop: ReturnType<typeof createFixedStepLoop>;
    const update = vi.fn(() => loop.stop());
    loop = createFixedStepLoop(13, update, scheduler);

    loop.start();
    scheduler.fireNext(0);
    scheduler.fireNext(1_000 / 13);

    expect(update).toHaveBeenCalledTimes(1);
    expect(scheduler.pendingCount).toBe(0);
  });

  it('ignores canceled host callbacks delivered after resume or restart', () => {
    const scheduler = new ManualFrameScheduler();
    const update = vi.fn();
    const render = vi.fn();
    const loop = createFixedStepLoop(13, update, scheduler, render);
    loop.start();
    scheduler.fireNext(0);
    loop.suspend(); // Cancels frame 2.
    loop.resume();
    scheduler.deliverCancelled(2, 1_000);
    expect(render).toHaveBeenCalledTimes(1);
    expect(scheduler.pendingCount).toBe(1);
    scheduler.fireNext(1_000);
    expect(update).not.toHaveBeenCalled();

    loop.stop(); // Cancels frame 4.
    loop.start();
    scheduler.deliverCancelled(4, 9_000);
    expect(scheduler.pendingCount).toBe(1);
    scheduler.fireNext(9_000);
    expect(update).not.toHaveBeenCalled();
    loop.stop();
  });

  it('keeps authoritative navigation identical under 30, 60 and 144 Hz presentation', () => {
    const checkpoints = [30, 60, 144].map(displayRate => {
      const scheduler = new ManualFrameScheduler();
      const store = createAppStore(createGameModule(demo, rules));
      store.getState().startGame('surveyor');
      const render = vi.fn();
      const snapshots = new Map<number, WorldState | null>();
      const loop = createFixedStepLoop(
        13,
        () => {
          const nextTick = (store.getState().world?.tick ?? 0) + 1;
          // Commands are indexed by simulation tick, not by display callback.
          store.getState().advanceWorld({
            accelerate: nextTick <= 7,
            decelerate: nextTick > 7,
            turnLeft: nextTick >= 9,
            turnRight: nextTick < 9,
          });
          if ([3, 7, 13].includes(nextTick)) snapshots.set(nextTick, store.getState().world);
        },
        scheduler,
        render
      );
      loop.start();
      Array.from({ length: displayRate + 1 }, (_, index) => index).forEach(index =>
        scheduler.fireNext((index * 1000) / displayRate + index * 0.00001)
      );
      expect(render).toHaveBeenCalledTimes(displayRate + 1);
      loop.stop();
      return snapshots;
    });
    expect([...checkpoints[0]!.keys()]).toEqual([3, 7, 13]);
    expect(checkpoints[1]).toEqual(checkpoints[0]);
    expect(checkpoints[2]).toEqual(checkpoints[0]);
  });
});
