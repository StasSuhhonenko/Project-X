import { Plane, Raycaster, Vector2, Vector3, type Camera } from 'three';
import type { Position } from '../../world/geometry';
import { pickNearest, type ScreenObject } from './scene-math';

export function attachPicking(
  canvas: HTMLCanvasElement,
  camera: Camera,
  source: () => Readonly<{
    objects: readonly ScreenObject[];
    docked: boolean;
    onSelect: (id: string | null) => void;
    onCursorWorld: (position: Position | null) => void;
  }>
) {
  const raycaster = new Raycaster();
  const plane = new Plane(new Vector3(0, 1, 0), 0);
  const cursor = new Vector2();
  const hit = new Vector3();
  // The camera follows the ship, so a still cursor points at a moving world
  // spot. Keep the last screen point and reproject it after every camera move.
  let screen: Readonly<{ clientX: number; clientY: number; bounds: DOMRect }> | null = null;
  const coordinates = (event: PointerEvent) => {
    if (event.target !== canvas) return null;
    const bounds = canvas.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return null;
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top, bounds };
  };
  const select = (event: PointerEvent) => {
    if (event.button !== 0) return;
    const point = coordinates(event);
    if (!point) return;
    const state = source();
    state.onSelect(pickNearest(state.objects, point.x, point.y, state.docked));
  };
  const move = (event: PointerEvent) => {
    // A dragging finger is not a cursor: following it would steer the ship
    // whenever mouse steering is on.
    if (event.pointerType === 'touch') return;
    const point = coordinates(event);
    if (!point) return;
    screen = { clientX: event.clientX, clientY: event.clientY, bounds: point.bounds };
    reproject();
  };
  /** Report the flight-plane point under the last cursor position, in world metres. */
  const reproject = (resized = false) => {
    if (!screen) return;
    if (resized) screen = { ...screen, bounds: canvas.getBoundingClientRect() };
    const { left, top, width, height } = screen.bounds;
    const x = screen.clientX - left;
    const y = screen.clientY - top;
    if (width <= 0 || height <= 0 || x < 0 || y < 0 || x > width || y > height) return leave();
    cursor.set((x / width) * 2 - 1, 1 - (y / height) * 2);
    raycaster.setFromCamera(cursor, camera);
    const intersection = raycaster.ray.intersectPlane(plane, hit);
    source().onCursorWorld(intersection ? { x: hit.x, y: hit.z } : null);
  };
  const leave = () => {
    screen = null;
    source().onCursorWorld(null);
  };
  canvas.addEventListener('pointerdown', select);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerleave', leave);
  return {
    reproject,
    resetCursor: leave,
    dispose: () => {
      canvas.removeEventListener('pointerdown', select);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerleave', leave);
      leave();
    },
  };
}
