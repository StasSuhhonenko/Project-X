import type { GameState } from '../../world/game-state';

export const clampUnit = (value: number): number => Math.max(0, Math.min(1, value));
const smooth = (value: number): number => {
  const t = clampUnit(value);
  return t * t * (3 - 2 * t);
};

/** Horizontal view width in contracted metres. Approach remains a close view. */
export function targetViewWidth(mode: GameState['travel']['mode']): number {
  if (mode === 'rail') return 250_000;
  if (mode === 'cruise') return 50_000;
  return 5_000;
}

export function easeViewWidth(current: number, target: number, seconds: number): number {
  return current + (target - current) * (1 - Math.exp(-Math.max(0, seconds) * 3));
}

/** Display scaling never changes simulation positions or interaction ranges. */
export function minimumSizeScale(diameter: number, minPixels: number, metresPerPixel: number): number {
  return Math.max(1, (minPixels * metresPerPixel) / diameter);
}

/** Screen position in CSS pixels; radius is the displayed half-size of the object in CSS pixels. */
export type ScreenObject = Readonly<{ id: string; x: number; y: number; radius: number; visible: boolean }>;

/** Tiny objects stay clickable within this many CSS pixels of their centre. */
const MINIMUM_PICK_RADIUS = 30;

/** Pick the nearest visible object whose displayed footprint, or the minimum radius, contains the click. */
export function pickNearest(objects: readonly ScreenObject[], x: number, y: number, docked = false): string | null {
  if (docked) return null;
  return objects.reduce<{ id: string | null; distance: number }>(
    (best, item) => {
      if (!item.visible) return best;
      const distance = Math.hypot(item.x - x, item.y - y);
      if (distance > Math.max(MINIMUM_PICK_RADIUS, item.radius)) return best;
      if (best.id !== null && distance >= best.distance) return best;
      return { id: item.id, distance };
    },
    { id: null, distance: Infinity }
  ).id;
}

/** Catch age is display time since leaving rail mode; infinity means no catch. */
export function bubbleOpacity(travel: GameState['travel'], launchSeconds: number, catchAge: number): number {
  if (travel.mode === 'rail') return 1;
  if (travel.mode === 'rail-approach') return smooth(travel.elapsedSeconds - (launchSeconds - 1));
  return 1 - smooth(catchAge / 0.6);
}

export function transitOpacity(travel: GameState['travel'], duration: number, arrivalAge: number): number {
  if (travel.mode === 'port-transit') return smooth(travel.elapsedSeconds / duration);
  return 1 - smooth(arrivalAge / 0.5);
}
