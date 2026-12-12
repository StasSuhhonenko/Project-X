import { describe, expect, it } from 'vitest';
import published from '../public/game/module.json';
import { createGameStore } from '../shell/game-store';
import { attachKeyboardInput } from '../shell/input/keyboard-input';
import { GameContentSchema } from '../world/content-schema';

const content = GameContentSchema.parse(published);
function fixture() {
  const windowTarget = new EventTarget();
  const documentTarget = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const store = createGameStore(content, { read: async () => null, write: async () => {} });
  store.getState().startNewGame();
  const detach = attachKeyboardInput(
    store,
    () => store.getState().setCursorWorld(null),
    windowTarget as unknown as Window,
    documentTarget as unknown as Document
  );
  const key = (
    type: 'keydown' | 'keyup',
    code: string,
    options: { repeat?: boolean; owned?: boolean; ctrlKey?: boolean } = {}
  ) => {
    const event = new Event(type, { cancelable: true });
    Object.assign(event, { code, repeat: false, altKey: false, ctrlKey: false, metaKey: false, ...options });
    if (options.owned) Object.defineProperty(event, 'composedPath', { value: () => [{ closest: () => ({}) }] });
    windowTarget.dispatchEvent(event);
    return event;
  };
  return { windowTarget, documentTarget, store, detach, key };
}

describe('keyboard adapter', () => {
  it('ignores repeated actions and only prevents default for handled keys', () => {
    const { key, store, detach } = fixture();
    expect(key('keydown', 'KeyM').defaultPrevented).toBe(true);
    expect(store.getState().mouseSteering).toBe(true);
    key('keydown', 'KeyM', { repeat: true });
    expect(store.getState().mouseSteering).toBe(true);
    key('keydown', 'KeyE');
    expect(store.getState().game!.travel.mode).toBe('manoeuvre');
    key('keydown', 'KeyE', { repeat: true });
    expect(store.getState().refusal).toBeNull();
    key('keydown', 'KeyC');
    key('keydown', 'KeyC', { repeat: true });
    expect(store.getState().game!.travel.mode).toBe('cruise');
    store.getState().select('selected');
    key('keydown', 'Escape', { repeat: true });
    expect(store.getState().selectedId).toBe('selected');
    key('keydown', 'Escape');
    expect(store.getState().selectedId).toBeNull();
    expect(key('keydown', 'KeyQ').defaultPrevented).toBe(false);
    expect(key('keydown', 'KeyW', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(store.getState().held.keyboard.throttleUp).toBe(false);
    detach();
  });

  it('lets fields own typing but releases keys that were pressed before field focus', () => {
    const { key, store, detach } = fixture();
    expect(key('keydown', 'KeyW', { owned: true }).defaultPrevented).toBe(false);
    expect(store.getState().held.keyboard.throttleUp).toBe(false);
    key('keydown', 'KeyM', { owned: true });
    expect(store.getState().mouseSteering).toBe(false);
    key('keydown', 'KeyW');
    key('keydown', 'KeyW', { repeat: true });
    expect(store.getState().held.keyboard.throttleUp).toBe(true);
    expect(key('keyup', 'KeyW', { owned: true }).defaultPrevented).toBe(false);
    expect(store.getState().held.keyboard.throttleUp).toBe(false);
    detach();
  });

  it('clears held keys and cursor on blur, hidden document, focus into an input, and cleanup', () => {
    const { windowTarget, documentTarget, key, store, detach } = fixture();
    key('keydown', 'KeyD');
    store.getState().setCursorWorld({ x: 1, y: 1 });
    windowTarget.dispatchEvent(new Event('blur'));
    expect(store.getState().held.keyboard.turnRight).toBe(false);
    expect(store.getState().cursorWorld).toBeNull();
    key('keydown', 'KeyW');
    documentTarget.visibilityState = 'hidden';
    documentTarget.dispatchEvent(new Event('visibilitychange'));
    expect(store.getState().held.keyboard.throttleUp).toBe(false);
    key('keydown', 'KeyW');
    const focus = new Event('focusin');
    Object.defineProperty(focus, 'composedPath', { value: () => [{ closest: () => ({}) }] });
    documentTarget.dispatchEvent(focus);
    expect(store.getState().held.keyboard.throttleUp).toBe(false);
    key('keydown', 'KeyW');
    detach();
    expect(store.getState().held.keyboard.throttleUp).toBe(false);
    key('keydown', 'KeyW');
    key('keydown', 'KeyM');
    expect(store.getState().held.keyboard.throttleUp).toBe(false);
    expect(store.getState().mouseSteering).toBe(false);
  });
});
