import { z } from 'zod';
import raw from '../cargo-pod-art.json';

const finite = z.number().finite();
export const cargoPodArt = z
  .object({
    image: z.string().regex(/^assets\/cargo-pod\/[a-z-]+\.svg$/),
    nativeSize: z.object({ width: finite.positive(), height: finite.positive() }).strict().readonly(),
    transform: z.object({ a: finite, b: finite, c: finite, d: finite, tx: finite, ty: finite }).strict().readonly(),
  })
  .strict()
  .readonly()
  .parse(raw);
