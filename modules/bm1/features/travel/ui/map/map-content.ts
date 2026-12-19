/** Maintained UI-21 source registration; no navigation policy lives here. */
import { z } from 'zod';
import { devFreeze } from '@engine/simulation/dev-checks';
import { runtimeAssetUrl } from '../../../../shell/artwork/runtime-assets';
import { HudFieldSchema } from '../../../../shell/hud/hud-content';
import { asteroidArt } from '../../../../shell/viewport/asteroid-content';
import raw from './map-data.json';
import { MAP_LAYOUT as layout } from './map-layout';

const n = z.number().finite();
const asset = z.string().regex(/^map-[a-z]+\.svg$/);
export const MapContentSchema = z
  .object({
    frame: asset,
    selected: asset,
    fleetBlips: z.tuple([asset, asset]).readonly(),
    /** One tight artwork frame per map colour code; offsets are from the system's marker point. */
    markerFrames: z
      .array(
        z
          .object({
            code: z.number().int().min(1).max(7),
            file: z.string().regex(/^map-marker-[1-7]\.svg$/),
            offsetX: n,
            offsetY: n,
            width: n.positive(),
            height: n.positive(),
          })
          .strict()
          .readonly()
      )
      .readonly(),
    maskPath: z.string().min(1),
    fields: z
      .array(
        z
          .object({
            field: HudFieldSchema,
            transform: z.tuple([n, n, n, n, n, n]).readonly(),
          })
          .strict()
          .readonly()
      )
      .readonly(),
    markers: z
      .array(
        z
          .object({
            systemId: z.number().int().positive(),
            offset: z.number().int(),
            x: n,
            y: n,
            paths: z.array(z.string()).min(1).readonly(),
          })
          .strict()
          .readonly()
      )
      .length(50)
      .readonly(),
    controls: z
      .array(
        z
          .object({
            offset: z.number().int(),
            layer: z.number().int(),
            left: n,
            top: n,
            right: n,
            bottom: n,
          })
          .strict()
          .readonly()
      )
      .readonly(),
  })
  .strict()
  .superRefine((v, c) => {
    const ids = new Set(v.markers.map(m => m.systemId));
    if (ids.size !== 50 || [...ids].some(id => id < 1 || id > 50)) {
      c.addIssue({ code: 'custom', message: 'Original marker IDs 1 through 50 required' });
    }
    if (
      !v.controls.some(c => c.offset === layout.closeOffset) ||
      !v.controls.some(c => c.offset === layout.blockerOffset)
    ) {
      c.addIssue({ code: 'custom', message: 'Source Close and blocker required' });
    }
    if (v.controls.length !== 2 || v.controls.some(c => c.right <= c.left || c.bottom <= c.top)) {
      c.addIssue({ code: 'custom', message: 'Positive source control geometry required' });
    }
    const codes = v.markerFrames.map(frame => frame.code);
    if (
      v.markerFrames.length !== 7 ||
      new Set(codes).size !== 7 ||
      v.markerFrames.some(frame => frame.file !== `map-marker-${frame.code}.svg`)
    ) {
      c.addIssue({ code: 'custom', message: 'One marker frame for each colour code 1 through 7 required' });
    }
    if (v.frame !== 'map-frame.svg' || v.selected !== 'map-current.svg') {
      c.addIssue({ code: 'custom', message: 'Distinct source asset owners required' });
    }
    if (new Set(v.fields.map(f => f.field.offset)).size !== 51 || v.fields.length !== 51) {
      c.addIssue({ code: 'custom', message: 'Maptext and fifty source name fields required' });
    }
    const expected = `M${layout.maskRight},${layout.maskTop} L${layout.maskRight},${layout.maskBottom} L${layout.maskLeft},${layout.maskBottom} L${layout.maskLeft},${layout.maskTop} L${layout.maskRight},${layout.maskTop} Z`;
    if (v.maskPath !== expected) {
      c.addIssue({ code: 'custom', message: 'Exact authored map mask required' });
    }
  })
  .readonly();
export const mapContent = MapContentSchema.parse(raw);
export const mapAsset = (file: string) => runtimeAssetUrl(`assets/map/${file}`);
export const mapAssets = devFreeze([
  mapContent.frame,
  mapContent.selected,
  ...mapContent.fleetBlips,
  ...mapContent.markerFrames.map(frame => frame.file),
]);
export const asteroidMapAsset = runtimeAssetUrl(asteroidArt.mapImage);
