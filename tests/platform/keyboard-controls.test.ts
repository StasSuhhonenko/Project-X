/** Browser key mapping and blur cleanup are tested through the narrow adapter. */
import { describe, expect, it } from 'vitest';
import { createKeyboardControls } from '../../src/platform/keyboard/keyboard-controls';

describe('keyboard zoom controls', () => {
  it.each([
    ['KeyZ', 'ctrlKey', 'fireSecondary'],
    ['KeyZ', 'metaKey', 'fireSecondary'],
    ['ArrowLeft', 'altKey', 'turnLeft'],
  ] as const)('leaves %s with %s to the browser and releases previously held input', (code, modifier, action) => {
    const target = new EventTarget();
    const keyboard = createKeyboardControls(target as Window);
    const key = (type: 'keydown' | 'keyup', modified: boolean) => {
      const event = Object.assign(new Event(type, { cancelable: true }), { code, [modifier]: modified });
      target.dispatchEvent(event);
      return event;
    };
    const modifiedDown = key('keydown', true);
    expect({ prevented: modifiedDown.defaultPrevented, active: keyboard.sample()[action] }).toEqual({
      prevented: false,
      active: false,
    });
    expect(key('keydown', false).defaultPrevented).toBe(true);
    expect(keyboard.sample()[action]).toBe(true);
    expect(key('keyup', true).defaultPrevented).toBe(false);
    expect(keyboard.sample()[action]).toBe(false);
    keyboard.dispose();
  });

  it('gives forms and semantic controls ownership and releases held flight input on focus transfer', () => {
    const target = new EventTarget();
    const keyboard = createKeyboardControls(target as Window);
    const field = { closest: () => ({}) };
    const key = (type: string, code: string, interactive = false, prevented = false) => {
      const event = Object.assign(new Event(type, { cancelable: true }), {
        code,
        composedPath: () => (interactive ? [field, target] : [target]),
      });
      if (prevented) event.preventDefault();
      target.dispatchEvent(event);
      return event;
    };
    key('keydown', 'ArrowUp');
    expect(keyboard.sample().accelerate).toBe(true);
    target.dispatchEvent(Object.assign(new Event('focusin'), { composedPath: () => [field, target] }));
    expect(keyboard.sample().accelerate).toBe(false);
    expect(key('keydown', 'Space', true).defaultPrevented).toBe(false);
    expect(keyboard.sample().firePrimary).toBe(false);
    expect(key('keydown', 'ArrowLeft', false, true).defaultPrevented).toBe(true);
    expect(keyboard.sample().turnLeft).toBe(false);
    key('keydown', 'Space');
    expect(keyboard.sample().firePrimary).toBe(true);
    key('keyup', 'Space', true);
    expect(keyboard.sample().firePrimary).toBe(false);
    keyboard.dispose();
    expect(key('keydown', 'Space').defaultPrevented).toBe(false);
  });
  it('samples held comma/period keys and clears them on blur and disposal', () => {
    const target = new EventTarget();
    const keyboard = createKeyboardControls(target as Window);
    const dispatchKey = (type: string, code: string) => {
      target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { code }));
    };
    dispatchKey('keydown', 'Comma');
    dispatchKey('keydown', 'Period');
    dispatchKey('keydown', 'Space');
    expect(keyboard.sample()).toMatchObject({ zoomOut: true, zoomIn: true });
    expect(keyboard.sample().firePrimary).toBe(true);
    dispatchKey('keyup', 'Comma');
    expect(keyboard.sample()).toMatchObject({ zoomOut: false, zoomIn: true });
    target.dispatchEvent(new Event('blur'));
    expect(keyboard.sample()).toMatchObject({ zoomOut: false, zoomIn: false, firePrimary: false });
    keyboard.dispose();
    dispatchKey('keydown', 'Comma');
    expect(keyboard.sample().zoomOut).toBe(false);
  });
});
