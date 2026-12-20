import { z } from 'zod';
import raw from './asteroid-art.json';

const n = z.number().finite();
const transform = z.object({ a: n, b: n, c: n, d: n, tx: n, ty: n }).strict().readonly();
const image = z.string().regex(/^assets\/asteroids\/[a-z0-9-]+\.svg$/);
export const asteroidArt = z
  .object({
    art: z
      .array(
        z
          .object({
            artType: z.number().int().min(1).max(3),
            image,
            width: n.positive(),
            height: n.positive(),
            transform,
            mediaId: z.number().int(),
          })
          .strict()
          .readonly()
      )
      .length(3)
      .readonly(),
    flash: z
      .array(
        z
          .object({
            frame: z.number().int().min(3).max(16),
            image,
            transform,
            colorHex: z.string().regex(/^[0-9a-f]{60}$/),
          })
          .strict()
          .readonly()
      )
      .length(14)
      .readonly(),
    mapImage: image,
  })
  .strict()
  .superRefine((value, context) => {
    if (value.art.some((row, i) => row.artType !== i + 1) || value.flash.some((row, i) => row.frame !== i + 3))
      context.addIssue({ code: 'custom', message: 'Ordered source art and harvest frames required' });
  })
  .readonly()
  .parse(raw);
