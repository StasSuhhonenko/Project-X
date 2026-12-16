import { z } from 'zod';

/** Local published media only; modules cannot supply remote playback URLs. */
export const AudioAssetPathSchema = z.string().regex(/^assets\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:wav|mp3|ogg)$/);
export const AudioContentSchema = z
  .object({
    travel: AudioAssetPathSchema.optional(),
    communication: AudioAssetPathSchema.optional(),
    sounds: z.record(z.string().min(1).max(128), AudioAssetPathSchema).readonly().optional(),
  })
  .strict()
  .readonly();
