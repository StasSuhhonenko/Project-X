/** Which d-pad directions a touch point selects. Pure: no DOM or React. */
export type DpadDirection = 'up' | 'down' | 'left' | 'right';

/**
 * Fraction of the pad radius around the centre where a touch selects nothing,
 * so a thumb resting on the middle does not drift into a direction.
 */
const DEAD_ZONE = 0.2;

/**
 * An axis counts when the touch lies within 67.5° of it, which splits the
 * circle into eight equal 45° sectors: four straight directions and four
 * diagonals that hold both neighbouring directions at once.
 */
const DIAGONAL_RATIO = Math.tan((67.5 * Math.PI) / 180);

/**
 * Resolve a touch point to the held directions.
 *
 * `offsetX` and `offsetY` are the touch position minus the pad centre in CSS
 * pixels, with positive Y pointing down the screen. `radius` is the pad radius
 * in the same units. A touch outside the pad still resolves by its angle, so a
 * thumb that slides past the edge keeps steering. The vertical direction comes
 * first in the result.
 */
export function resolveDpadDirections(offsetX: number, offsetY: number, radius: number): readonly DpadDirection[] {
  if (!(radius > 0) || !Number.isFinite(offsetX) || !Number.isFinite(offsetY)) return [];
  if (Math.hypot(offsetX, offsetY) < radius * DEAD_ZONE) return [];
  const horizontalX = Math.abs(offsetX);
  const verticalY = Math.abs(offsetY);
  const vertical: readonly DpadDirection[] =
    verticalY * DIAGONAL_RATIO >= horizontalX ? [offsetY < 0 ? 'up' : 'down'] : [];
  const horizontal: readonly DpadDirection[] =
    horizontalX * DIAGONAL_RATIO >= verticalY ? [offsetX < 0 ? 'left' : 'right'] : [];
  return [...vertical, ...horizontal];
}
