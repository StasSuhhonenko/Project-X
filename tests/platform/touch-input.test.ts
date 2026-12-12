/** Touch holds, d-pad sectors and device detection, tested without a browser. */
import { describe, expect, it, vi } from 'vitest';
import { createCoarsePointerQuery } from '../../src/platform/touch/coarse-pointer';
import { resolveDpadDirections } from '../../src/platform/touch/dpad-directions';
import { createTouchInput, type TouchHold } from '../../src/platform/touch/touch-input';
import { createTouchPlayerControls } from '../../src/platform/touch/touch-player-controls';
import { combinePlayerControls, IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';

function fixture() {
  const windowTarget = new EventTarget();
  const documentTarget = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState });
  const log: string[] = [];
  const onHeldChange = vi.fn<(keys: ReadonlySet<string>) => void>();
  const input = createTouchInput({ onHeldChange, windowTarget, documentTarget });
  const hold = (key: string, tag = key): TouchHold => ({
    key,
    press: () => log.push(`press ${tag}`),
    release: () => log.push(`release ${tag}`),
  });
  const held = (): readonly string[] => [...(onHeldChange.mock.lastCall?.[0] ?? [])].sort();
  return { windowTarget, documentTarget, input, log, hold, held };
}

describe('d-pad directions', () => {
  it.each([
    [0, -50, ['up']],
    [0, 50, ['down']],
    [-50, 0, ['left']],
    [50, 0, ['right']],
    [-40, -40, ['up', 'left']],
    [40, 40, ['down', 'right']],
    // 20° off vertical stays straight; 30° off vertical is already diagonal.
    [Math.sin(Math.PI / 9) * 50, -Math.cos(Math.PI / 9) * 50, ['up']],
    [Math.sin(Math.PI / 6) * 50, -Math.cos(Math.PI / 6) * 50, ['up', 'right']],
    // A thumb past the edge keeps steering by angle.
    [0, -400, ['up']],
  ] as const)('resolves offset (%f, %f) to %j', (x, y, expected) => {
    expect(resolveDpadDirections(x, y, 80)).toEqual(expected);
  });

  it('selects nothing in the dead zone or for unusable input', () => {
    expect(resolveDpadDirections(5, -5, 80)).toEqual([]);
    expect(resolveDpadDirections(50, 0, 0)).toEqual([]);
    expect(resolveDpadDirections(Number.NaN, 10, 80)).toEqual([]);
  });
});

describe('touch input', () => {
  it('presses once per control and releases when the last finger lifts', () => {
    const { input, log, hold, held } = fixture();
    input.hold(1, [hold('fire')]);
    input.hold(2, [hold('fire')]);
    expect(log).toEqual(['press fire']);
    input.releasePointer(1);
    expect(log).toEqual(['press fire']);
    expect(held()).toEqual(['fire']);
    input.releasePointer(2);
    input.releasePointer(2);
    expect(log).toEqual(['press fire', 'release fire']);
    expect(held()).toEqual([]);
  });

  it('slides one finger between controls, pressing new ones and releasing old ones', () => {
    const { input, log, hold, held } = fixture();
    input.hold(1, [hold('up')]);
    input.hold(1, [hold('up'), hold('left')]);
    input.hold(1, [hold('left')]);
    input.hold(1, []);
    expect(log).toEqual(['press up', 'press left', 'release up', 'release left']);
    expect(held()).toEqual([]);
  });

  it('releases through the callback that pressed, even after the control leaves the layout', () => {
    const { input, log, hold } = fixture();
    input.hold(1, [hold('fire', 'old')]);
    input.hold(2, [hold('zoom')]);
    input.retainKeys(new Set(['zoom']));
    expect(log).toEqual(['press old', 'press zoom', 'release old']);
    // The finger that held the dropped control lifts later without a second release.
    input.releasePointer(1);
    expect(log).toEqual(['press old', 'press zoom', 'release old']);
  });

  it('ignores a slide from a finger released by focus loss or a lift until it presses again', () => {
    const { windowTarget, input, log, hold, held } = fixture();
    input.hold(1, [hold('up')]);
    input.move(1, [hold('up'), hold('left')]);
    // The window loses focus and the browser never reports this finger's lift.
    windowTarget.dispatchEvent(new Event('blur'));
    input.move(1, [hold('left')]);
    expect(held()).toEqual([]);
    input.hold(2, [hold('down')]);
    input.releasePointer(2);
    input.move(2, [hold('down')]);
    expect(log).toEqual(['press up', 'press left', 'release up', 'release left', 'press down', 'release down']);
    // A fresh press makes the finger steer again.
    input.hold(1, [hold('right')]);
    input.move(1, [hold('down')]);
    expect(held()).toEqual(['down']);
  });

  it('releases everything on focus loss, a hidden page and disposal', () => {
    const { windowTarget, documentTarget, input, log, hold } = fixture();
    input.hold(1, [hold('up')]);
    windowTarget.dispatchEvent(new Event('blur'));
    input.hold(1, [hold('down')]);
    documentTarget.visibilityState = 'hidden';
    documentTarget.dispatchEvent(new Event('visibilitychange'));
    input.hold(2, [hold('left')]);
    input.dispose();
    input.hold(3, [hold('right')]);
    windowTarget.dispatchEvent(new Event('blur'));
    expect(log).toEqual(['press up', 'release up', 'press down', 'release down', 'press left', 'release left']);
  });
});

describe('touch player controls', () => {
  it('samples held flags and merges with the keyboard so either source holds', () => {
    const touch = createTouchPlayerControls();
    touch.press('accelerate');
    touch.press('firePrimary');
    const keyboard = { ...IDLE_PLAYER_CONTROLS, turnLeft: true, accelerate: false };
    expect(combinePlayerControls(keyboard, touch.sample())).toMatchObject({
      accelerate: true,
      turnLeft: true,
      firePrimary: true,
      decelerate: false,
    });
    touch.release('accelerate');
    expect(touch.sample().accelerate).toBe(false);
    touch.reset();
    expect(touch.sample()).toEqual(combinePlayerControls(IDLE_PLAYER_CONTROLS));
  });
});

describe('coarse pointer detection', () => {
  it('follows the media query and treats a missing matchMedia as a mouse device', () => {
    const media = Object.assign(new EventTarget(), { matches: true });
    const query = createCoarsePointerQuery({ matchMedia: () => media as unknown as MediaQueryList });
    const onChange = vi.fn();
    const unsubscribe = query.subscribe(onChange);
    expect(query.matches()).toBe(true);
    media.matches = false;
    media.dispatchEvent(new Event('change'));
    expect({ matches: query.matches(), calls: onChange.mock.calls.length }).toEqual({ matches: false, calls: 1 });
    unsubscribe();
    media.dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(createCoarsePointerQuery({}).matches()).toBe(false);
    expect(createCoarsePointerQuery(undefined).matches()).toBe(false);
  });
});
