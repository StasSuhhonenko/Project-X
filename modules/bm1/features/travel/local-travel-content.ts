/** Shared validated composition for headless overlap and spatial presentation. */
import { z } from 'zod';
import raw from '../../world/special-location-art.json';

const finite = z.number().finite();
const bounds = z.object({ left: finite, top: finite, right: finite, bottom: finite }).strict().readonly();
const image = z.string().regex(/^assets\/[a-zA-Z0-9/_.-]+$/);
const layer = z
  .object({
    image,
    nativeSize: z.object({ width: finite.positive(), height: finite.positive() }).strict().readonly(),
    pivot: z
      .object({ x: finite.min(0).max(1), y: finite.min(0).max(1) })
      .strict()
      .readonly(),
    transform: z.object({ a: finite, b: finite, c: finite, d: finite, tx: finite, ty: finite }).strict().readonly(),
    rotationDegreesPerTick: finite,
    interactive: z.literal(true).optional(),
  })
  .strict()
  .readonly();
export const specialLocationArt = z
  .object({
    sourceSha256: z.string().regex(/^[a-f0-9]{64}$/),
    wormhole: z
      .object({
        bounds,
        layers: z
          .array(layer)
          .min(1)
          .refine(
            layers => layers.filter(layer => layer.interactive).length === 1,
            'Exactly one wormhole layer owns pointer input.'
          )
          .readonly(),
        openingSound: image,
      })
      .strict()
      .readonly(),
    nebula: z
      .object({ image, bounds, opacity: finite.min(0).max(1) })
      .strict()
      .readonly(),
  })
  .strict()
  .readonly()
  .parse(raw);
