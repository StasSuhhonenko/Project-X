import { createBrowserSimulationLifecycle } from '@engine/platform/browser/browser-simulation-lifecycle';
import { TICK_SECONDS } from '../world/advance-game';
import type { GameStore } from './game-store';
import { attachKeyboardInput } from './input/keyboard-input';

export function startGameLoop(store: GameStore, resetCursor: () => void): () => void {
  const detachInput = attachKeyboardInput(store, resetCursor);
  const lifecycle = createBrowserSimulationLifecycle({
    framesPerSecond: 1 / TICK_SECONDS,
    update: store.getState().tick,
  });
  lifecycle.start();
  return () => {
    lifecycle.stop();
    detachInput();
    store.getState().releaseHeld('touch');
  };
}
