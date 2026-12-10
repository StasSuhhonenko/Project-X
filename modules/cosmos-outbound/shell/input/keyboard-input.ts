import { eventHasUiInputOwner } from '@engine/platform/keyboard/ui-input-ownership';
import type { GameStore } from '../game-store';
import type { MovementKey } from './flight-controls';

const isMovementKey = (code: string): code is MovementKey => ['KeyW', 'KeyS', 'KeyA', 'KeyD'].includes(code);

export function attachKeyboardInput(
  store: GameStore,
  windowTarget: Window = window,
  documentTarget: Document = document
): () => void {
  const keydown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || eventHasUiInputOwner(event) || event.altKey || event.ctrlKey || event.metaKey) return;
    const actions = store.getState();
    if (isMovementKey(event.code)) {
      event.preventDefault();
      actions.setHeldKey(event.code, true);
      return;
    }
    const commands: Readonly<Record<string, (() => void) | undefined>> = {
      KeyM: actions.toggleMouseSteering,
      KeyC: actions.toggleCruise,
      KeyE: actions.interact,
      Escape: actions.clearSelection,
    };
    const command = commands[event.code];
    if (!command) return;
    event.preventDefault();
    if (!event.repeat) command();
  };
  const keyup = (event: KeyboardEvent): void => {
    if (!isMovementKey(event.code)) return;
    // Release even when focus moved into a field after the original keydown.
    store.getState().setHeldKey(event.code, false);
    if (!eventHasUiInputOwner(event)) event.preventDefault();
  };
  const release = (): void => store.getState().clearHeldKeys();
  const visibility = (): void => {
    if (documentTarget.visibilityState === 'hidden') release();
  };
  // Moving focus to an input must not keep an earlier flight key held.
  const focusin = (event: FocusEvent): void => {
    if (eventHasUiInputOwner(event)) release();
  };
  windowTarget.addEventListener('keydown', keydown);
  windowTarget.addEventListener('keyup', keyup);
  windowTarget.addEventListener('blur', release);
  documentTarget.addEventListener('visibilitychange', visibility);
  documentTarget.addEventListener('focusin', focusin);
  return () => {
    windowTarget.removeEventListener('keydown', keydown);
    windowTarget.removeEventListener('keyup', keyup);
    windowTarget.removeEventListener('blur', release);
    documentTarget.removeEventListener('visibilitychange', visibility);
    documentTarget.removeEventListener('focusin', focusin);
    release();
  };
}
