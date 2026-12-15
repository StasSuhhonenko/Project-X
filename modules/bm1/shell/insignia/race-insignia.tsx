/** One source race selector shared by the player's panels and ship contacts. */
import { z } from 'zod';
import { runtimeAssetUrl } from '../artwork/runtime-assets';
import raw from './insignia-art.json';

const TransformSchema = z
  .object({
    a: z.number().finite(),
    b: z.number().finite(),
    c: z.number().finite(),
    d: z.number().finite(),
    tx: z.number().finite(),
    ty: z.number().finite(),
  })
  .readonly();
const InstanceSchema = z.object({ transform: TransformSchema, alpha: z.number().min(0).max(1) }).readonly();
const art = z
  .object({
    frames: z
      .array(
        z
          .object({
            raceId: z.number().int().positive(),
            file: z.string().regex(/^race-[1-8]\.png$/),
            width: z.number().int().positive(),
            height: z.number().int().positive(),
            transform: TransformSchema,
          })
          .readonly()
      )
      .readonly(),
    instances: z.object({ hud: InstanceSchema, minimap: InstanceSchema, hail: InstanceSchema }).readonly(),
  })
  .readonly()
  .parse(raw);

export const insigniaInstances = art.instances;
export const raceInsigniaAssets = Object.freeze(art.frames.map(frame => runtimeAssetUrl(`assets/race/${frame.file}`)));

export function RaceInsignia({ raceId }: { readonly raceId: number | null }) {
  const frame = art.frames.find(frame => frame.raceId === raceId);
  if (!frame) return null;
  const m = frame.transform;
  return (
    <image
      data-race-insignia={raceId}
      href={runtimeAssetUrl(`assets/race/${frame.file}`)}
      width={frame.width}
      height={frame.height}
      transform={`matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.tx} ${m.ty})`}
      pointerEvents="none"
    />
  );
}
