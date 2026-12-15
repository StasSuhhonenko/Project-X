/** Maintained UI-24 ink boundary. Coordinates and lengths are source-stage
 * pixels. Each nested object/array is frozen at validation; callers cannot
 * alter the selected source frame or replace a staged asset reference. */
import { z } from 'zod';
import { devFreeze } from '@engine/simulation/dev-checks';
import { SourceMatrixSchema } from '../artwork/player-hull-art';
import { runtimeAssetUrl } from '../artwork/runtime-assets';
import raw from './terminal-data.json';

const finite = z.number().finite();
const PoseSchema = z
  .object({ frame: z.number().int(), file: z.string().regex(/^terminal-[a-z0-9-]+\.svg$/) })
  .strict()
  .readonly();
export const TerminalContentSchema = z
  .object({
    /** Hull-neutral explosion ink per held death frame. The selected hull is
     * painted beneath it from player-hull-art under the recorded Symbol2 parent. */
    death: z
      .array(
        z
          .object({
            frame: z.number().int(),
            file: z.string().regex(/^terminal-death-\d+\.svg$/),
            parent: SourceMatrixSchema,
          })
          .strict()
          .readonly()
      )
      .length(6)
      .readonly(),
    page: z.array(PoseSchema).length(7).readonly(),
    control: z
      .object({
        file: z.literal('terminal-control.svg'),
        scriptOffset: z.literal(1694),
        bounds: z.object({ left: finite, right: finite, top: finite, bottom: finite }).strict().readonly(),
      })
      .strict()
      .readonly(),
  })
  .strict()
  .superRefine((content, context) => {
    const fail = (message: string) => context.addIssue({ code: 'custom', message });
    if (
      content.death.map(p => p.frame).join(',') !== '21,22,23,24,25,26' ||
      content.death.some(p => p.file !== `terminal-death-${p.frame}.svg`)
    )
      fail('Death source pose ownership changed');
    if (
      content.page.map(p => p.frame).join(',') !== '1,13,25,26,28,40,41' ||
      content.page.some(p => p.file !== `terminal-page-${p.frame}.svg`)
    )
      fail('Terminal source keyframe ownership changed');
    const b = content.control.bounds;
    if (
      b.left !== 257.9477203369141 ||
      b.right !== 323.65227966308595 ||
      b.top !== 172.06396255493163 ||
      b.bottom !== 237.63603744506835
    )
      fail('Reincarnate source bounds changed');
  })
  .readonly();
export const terminalContent = TerminalContentSchema.parse(raw);
export const terminalAsset = (file: string) => runtimeAssetUrl(`assets/terminal/${file}`);
export const terminalAssets = devFreeze([
  terminalContent.control.file,
  ...terminalContent.page.map(p => p.file),
  ...terminalContent.death.map(p => p.file),
]);
/** Six explosion poses each hold one interval before the terminal scene begins. */
export const DEATH_DURATION_MS = (6 * 1000) / 13;
/** Page time starts at frame 1, independently of any preceding gameplay hold. */
export function terminalPose(elapsedMs: number, exiting = false) {
  const time = (Math.max(0, Number.isFinite(elapsedMs) ? elapsedMs : 0) * 13) / 1000;
  const frame = exiting ? Math.min(41, 28 + Math.floor(time)) : Math.min(26, 1 + Math.floor(time));
  if (exiting) return { frame, alpha: Math.max(0, 1 - time / 12) };
  if (frame < 13) return { frame, alpha: 0 };
  if (frame >= 26) return { frame, alpha: 1 };
  return { frame, alpha: Math.min(0.5, (time - 12) / 24) };
}
