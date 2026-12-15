/** Source facts are validated once at the maintained-content boundary. */
import { z } from 'zod';
import { entryAsset } from './entry-content';
import raw from './startup-data.json';

const asset = z.string().regex(/^startup-[a-z0-9-]+\.svg$/);
const frame = z.number().int().positive();
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const bounds = z.object({ left: z.number(), top: z.number(), right: z.number(), bottom: z.number() }).readonly();
export const StartupContentSchema = z
  .object({
    sourceSha256: hash,
    fps: z.number().positive(),
    introStartY: z.number().finite(),
    introExitY: z.number().finite(),
    titleStartFrame: frame,
    resetFrame: frame,
    cursorScriptOffset: frame,
    skip: z.object({ scriptOffset: frame, bounds }).readonly(),
    menuFadeFrames: frame,
    titles: z
      .array(
        z
          .object({
            asset,
            poses: z
              .array(
                z
                  .object({
                    start: frame,
                    finish: frame,
                    x: z.number().finite(),
                    alpha: z.number().min(0).max(1),
                  })
                  .readonly()
              )
              .min(1)
              .readonly(),
          })
          .readonly()
      )
      .length(2)
      .readonly(),
    labels: z
      .array(
        z
          .object({
            offset: frame,
            text: z.string().min(1),
            start: frame,
            finish: frame,
            asset,
            bar: bounds,
          })
          .readonly()
      )
      .length(9)
      .readonly(),
    slides: z
      .array(
        z
          .object({
            asset,
            libraryReference: frame,
            fullFrame: frame,
            poses: z
              .array(
                z.object({ start: frame, finish: frame, offset: frame, alpha: z.number().min(0).max(1) }).readonly()
              )
              .readonly(),
          })
          .readonly()
      )
      .length(9)
      .readonly(),
    slideshowFrames: frame,
    // These small, passive vector planes are bundled so the download indicator
    // itself needs no network request. Recovery authenticates their exact bytes.
    preloaderSvg: z
      .array(
        z
          .string()
          .startsWith('<svg ')
          .refine(svg => !/<(?:script|foreignObject|iframe|a)\b|\son\w+\s*=|\b(?:href|src)\s*=/i.test(svg))
      )
      .length(3)
      .readonly(),
    assets: z.array(z.object({ file: asset, sha256: hash }).readonly()).readonly(),
  })
  .readonly();
export const startupContent = StartupContentSchema.parse(raw);
export const startupArtworkAssets = startupContent.assets
  .filter(asset => !asset.file.startsWith('startup-preloader-'))
  .map(asset => entryAsset(asset.file));
