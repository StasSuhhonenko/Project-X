import { eventHasUiInputOwner } from '@engine/platform/keyboard/ui-input-ownership';
import type { GameStore } from '../game-store';
import type { MovementInput } from './flight-controls';

const MOVEMENT_KEYS: Readonly<Record<string, MovementInput | undefined>> = {
  KeyW: 'throttleUp',
  KeyS: 'throttleDown',
  KeyA: 'turnLeft',
  KeyD: 'turnRight',
};

export function attachKeyboardInput(
  store: GameStore,
  resetCursor: () => void,
  windowTarget: Window = window,
  documentTarget: Document = document
): () => void {
  const keydown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || eventHasUiInputOwner(event) || event.altKey || event.ctrlKey || event.metaKey) return;
    const actions = store.getState();
    const movement = MOVEMENT_KEYS[event.code];
    if (movement) {
      event.preventDefault();
      actions.setHeld('keyboard', movement, true);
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
    const movement = MOVEMENT_KEYS[event.code];
    if (!movement) return;
    // Release even when focus moved into a field after the original keydown.
    store.getState().setHeld('keyboard', movement, false);
    if (!eventHasUiInputOwner(event)) event.preventDefault();
  };
  // Touch holds are released by the touch overlay itself; the mouse cursor goes
  // with the keyboard because both belong to the window that lost focus.
  const release = (): void => {
    store.getState().releaseHeld('keyboard');
    resetCursor();
  };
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
