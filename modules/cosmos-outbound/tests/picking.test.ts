import { expect, it, vi } from 'vitest';
import published from '../public/game/module.json';
import { createGameStore } from '../shell/game-store';
import { attachKeyboardInput } from '../shell/input/keyboard-input';
import { createCameraRig } from '../shell/scene/camera-rig';
import { attachPicking } from '../shell/scene/picking';
import { GameContentSchema } from '../world/content-schema';

it('reprojects a stationary pointer on resize and forgets it on loss of input ownership', () => {
  const store = createGameStore(GameContentSchema.parse(published), { read: async () => null, write: vi.fn() });
  const viewport = { width: 800, height: 400 };
  const rig = createCameraRig(viewport, 5000);
  const bounds = vi.fn(() => ({ ...viewport, left: 0, top: 0 }));
  const canvas = Object.assign(new EventTarget(), { getBoundingClientRect: bounds });
  const picking = attachPicking(canvas as unknown as HTMLCanvasElement, rig.camera, () => ({
    objects: [],
    docked: false,
    onSelect: vi.fn(),
    onCursorWorld: store.getState().setCursorWorld,
  }));
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const detach = attachKeyboardInput(store, picking.resetCursor, win as Window, doc as unknown as Document);
  const move = () =>
    canvas.dispatchEvent(Object.assign(new Event('pointermove'), { clientX: 500, clientY: 200, pointerType: 'mouse' }));
  rig.update({ x: 0, y: 0 }, 5000, 0);
  move();
  expect(store.getState().cursorWorld?.x).toBeCloseTo(625);
  viewport.width = 1200;
  rig.update({ x: 0, y: 0 }, 5000, 0);
  picking.reproject(true);
  picking.reproject();
  expect(bounds).toHaveBeenCalledTimes(2);
  expect(store.getState().cursorWorld?.x).toBeCloseTo(-416.667);
  win.dispatchEvent(new Event('blur'));
  picking.reproject();
  expect(store.getState().cursorWorld).toBeNull();
  move();
  expect(store.getState().cursorWorld).not.toBeNull();
  doc.visibilityState = 'hidden';
  doc.dispatchEvent(new Event('visibilitychange'));
  picking.reproject();
  expect(store.getState().cursorWorld).toBeNull();
  detach();
  picking.dispose();
});
