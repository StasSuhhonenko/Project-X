/** Validated vessel reset policy shared by purchases and earned replacements. */
import { z } from 'zod';
import {
  NonNegativeNumberSchema,
  PlayerMotionComponentSchema,
  PositiveDefinitionIdSchema,
} from '../model/entity-components';

export const VesselReplacementSchema = z
  .object({
    vesselDefinitionId: PositiveDefinitionIdSchema,
    energy: z.number().finite().nonnegative(),
    motion: PlayerMotionComponentSchema,
    rotationDegrees: z.number().finite(),
    resetCloak: z.boolean().default(false),
    refill: z
      .object({ resourceId: z.string().min(1), units: NonNegativeNumberSchema })
      .strict()
      .readonly()
      .nullable(),
  })
  .strict()
  .readonly();
export type VesselReplacement = z.infer<typeof VesselReplacementSchema>;
