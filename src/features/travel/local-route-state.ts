import { z } from 'zod';

export const LocalRouteObjectStateSchema = z
  .object({
    id: z.string().min(1),
    aperturePercent: z.number().finite().min(0).max(100),
    openingSequence: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  })
  .strict()
  .readonly();
export type LocalRouteObjectState = z.infer<typeof LocalRouteObjectStateSchema>;

export const LocalRouteStateSchema = z
  .object({
    enteredTick: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    objects: z.array(LocalRouteObjectStateSchema).readonly(),
  })
  .strict()
  .readonly();
export type LocalRouteState = z.infer<typeof LocalRouteStateSchema>;
