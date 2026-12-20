/** Star particles for the launch screen. Their shapes and colours are the
 * original gameplay star symbols (white symbol 1 and grey symbol 229). The
 * original had no launch screen, so their placement is a fixed presentation
 * pattern: one square tile, in CSS pixels, repeated across the window. */
import { z } from 'zod';
import { nextRandomInteger } from '@engine/random/seeded-random';
import raw from '../viewport/sky-data.json';

const finite = z.number().finite();
const starSymbols = z
  .array(
    z
      .object({
        symbolId: z.number().int().positive(),
        color: z.number().int().min(0).max(0xffffff),
        radius: finite.positive(),
        polygon: z
          .array(z.object({ x: finite, y: finite }).strict())
          .min(3)
          .readonly(),
      })
      .strict()
      .readonly()
  )
  .min(1)
  .readonly()
  .parse(raw.stars);

/** Width and height of the repeating tile, in CSS pixels. */
export const LAUNCH_STAR_TILE = 360;
/** About one star per 7,000 square pixels: a little denser than the sparse
 * gameplay field, because the launch screen holds still. */
const STARS_PER_TILE = 18;
/** Star sizes as multiples of the symbol radius, in CSS pixels. */
const SCALES = [0.85, 1.25, 1.65] as const;
/** Any fixed seed gives a stable pattern across renders and page loads. */
const PATTERN_SEED = 0x51a2f1e1;

export interface LaunchStar {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  readonly path: string;
  readonly fill: string;
}

export const launchStars: readonly LaunchStar[] = (() => {
  let seed = PATTERN_SEED;
  const draw = (exclusiveMaximum: number) => {
    const step = nextRandomInteger(seed, exclusiveMaximum);
    seed = step.state;
    return step.value;
  };
  return Object.freeze(
    Array.from({ length: STARS_PER_TILE }, () => {
      const symbol = starSymbols[draw(starSymbols.length)]!;
      const [first, ...rest] = symbol.polygon.map(point => `${point.x * symbol.radius},${point.y * symbol.radius}`);
      return Object.freeze({
        x: draw(LAUNCH_STAR_TILE),
        y: draw(LAUNCH_STAR_TILE),
        scale: SCALES[draw(SCALES.length)]!,
        path: `M${first} ${rest.map(point => `L${point}`).join(' ')} Z`,
        fill: `#${symbol.color.toString(16).padStart(6, '0')}`,
      });
    })
  );
})();
