/** Release-only input and source-space coordinates at scaled and sliding panel positions. */
import { useEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { hudContent } from '../../shell/hud/hud-content';
import { powerPercentAt, PowerSlider } from './power-slider';

vi.mock('react', async original => ({
  ...(await original<typeof import('react')>()),
  useRef: () => ({ current: null }),
  useState: () => [false, vi.fn()],
  useEffect: vi.fn(),
}));

const control = hudContent.planes.find(plane => plane.id === 'UI-13')!.controls.find(row => row.offset === 54530)!;
function setup(drawnParentY = 282, scale = 1) {
  const onSet = vi.fn(() => true);
  const target = { setPointerCapture: vi.fn(), releasePointerCapture: vi.fn() };
  const tree = PowerSlider({
    control,
    channelId: 'reserves',
    value: 50,
    drawnParentY,
    toStage: (x, y) => ({ x: x / scale, y: y / scale }),
    onSet,
  });
  const handlers = tree.props as {
    onPointerDown: (event: unknown) => void;
    onPointerUp: (event: unknown) => void;
    onPointerCancel: () => void;
    onLostPointerCapture: () => void;
    onBlur: () => void;
    onKeyDown: (event: unknown) => void;
  };
  const event = (sourceY: number, x = 190, pointerId = 1) => ({
    button: 0,
    pointerId,
    clientX: x * scale,
    clientY: (drawnParentY + sourceY) * scale,
    currentTarget: target,
  });
  return { onSet, handlers, event, target };
}

describe('original power release controls', () => {
  it.each([
    [46, 100],
    [75, 50],
    [104, 0],
    [45, 101],
    [105, -2],
  ])('maps source y=%s to %s before balancing', (y, expected) => {
    expect(powerPercentAt(y)).toBe(expected);
  });

  it.each([
    [282, 1],
    [321, 1],
    [321, 2],
    [302, 2],
    [291.25, 0.6],
  ])('uses the drawn panel position %s at CSS scale %s', (parentY, scale) => {
    const { handlers, event, onSet, target } = setup(parentY, scale);
    handlers.onPointerDown(event(46));
    expect(onSet).not.toHaveBeenCalled();
    handlers.onPointerUp(event(75));
    expect(onSet).toHaveBeenCalledExactlyOnceWith({ channelId: 'reserves', percent: 50 });
    expect(target.setPointerCapture).toHaveBeenCalledWith(1);
    expect(target.releasePointerCapture).toHaveBeenCalledWith(1);
  });

  it('accepts a release beyond the mathematical track while still inside the source Hit', () => {
    const { handlers, event, onSet } = setup();
    handlers.onPointerDown(event(75));
    handlers.onPointerUp(event(105));
    expect(onSet).toHaveBeenCalledExactlyOnceWith({ channelId: 'reserves', percent: -2 });
  });

  it.each([
    [75, 170],
    [45, 190],
    [106, 190],
  ])('cancels releases outside the Hit at %j', (y, x) => {
    const { handlers, event, onSet } = setup();
    handlers.onPointerDown(event(75));
    handlers.onPointerUp(event(y, x));
    expect(onSet).not.toHaveBeenCalled();
  });

  it.each(['onPointerCancel', 'onLostPointerCapture', 'onBlur'] as const)('disarms on %s', method => {
    const { handlers, event, onSet } = setup();
    handlers.onPointerDown(event(75));
    handlers[method]();
    handlers.onPointerUp(event(75));
    expect(onSet).not.toHaveBeenCalled();
  });

  it('ignores unarmed and foreign pointer releases and publishes only once', () => {
    const { handlers, event, onSet } = setup();
    handlers.onPointerUp(event(75));
    handlers.onPointerDown(event(75));
    handlers.onPointerUp(event(46, 190, 2));
    expect(onSet).not.toHaveBeenCalled();
    handlers.onPointerUp(event(104));
    handlers.onPointerUp(event(104));
    expect(onSet).toHaveBeenCalledExactlyOnceWith({ channelId: 'reserves', percent: 0 });
  });

  it('disarms retained handlers on component unmount', () => {
    const { handlers, event, onSet } = setup();
    const cleanup = vi.mocked(useEffect).mock.calls.at(-1)![0]();
    handlers.onPointerDown(event(75));
    if (typeof cleanup === 'function') cleanup();
    handlers.onPointerUp(event(75));
    expect(onSet).not.toHaveBeenCalled();
  });

  it('supports keyboard slider semantics through the same operation', () => {
    const { handlers, onSet } = setup();
    const preventDefault = vi.fn();
    handlers.onKeyDown({ key: 'End', preventDefault });
    expect(onSet).toHaveBeenLastCalledWith({ channelId: 'reserves', percent: 100 });
    handlers.onKeyDown({ key: 'Home', preventDefault });
    expect(onSet).toHaveBeenLastCalledWith({ channelId: 'reserves', percent: 0 });
    handlers.onKeyDown({ key: 'ArrowDown', preventDefault });
    expect(onSet).toHaveBeenLastCalledWith({ channelId: 'reserves', percent: 49 });
  });
});
