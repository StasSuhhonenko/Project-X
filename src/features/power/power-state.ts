/** Serializable channel allocations; selected-module declarations own channel identity. */
import { z } from 'zod';

const ChannelIdSchema = z.string().regex(/^[a-z][a-z0-9-]*$/);
const PercentSchema = z.number().int().min(0).max(100);
export const PowerAllocationStateSchema = z
  .unknown()
  // Record parsing drops this key; reject it before that can conceal malformed input.
  .refine(
    value => value === null || typeof value !== 'object' || !Object.hasOwn(value, '__proto__'),
    'Power allocation cannot contain an own __proto__ property'
  )
  .pipe(z.record(ChannelIdSchema, PercentSchema))
  .readonly();
export type PowerAllocationState = z.infer<typeof PowerAllocationStateSchema>;

export const PowerChannelDeclarationsSchema = z
  .array(z.object({ id: ChannelIdSchema, initialPercent: PercentSchema }).strict().readonly())
  .min(1)
  .max(64)
  .refine(rows => new Set(rows.map(row => row.id)).size === rows.length, 'Power channel IDs must be unique')
  .readonly();

export const PowerAllocationIntentSchema = z
  .object({
    channelId: ChannelIdSchema,
    // Releases outside the mathematical track can exceed the stored percent range.
    percent: z.number().int().min(-1_000_000).max(1_000_000),
  })
  .strict()
  .readonly();
export type PowerAllocationIntent = z.infer<typeof PowerAllocationIntentSchema>;
