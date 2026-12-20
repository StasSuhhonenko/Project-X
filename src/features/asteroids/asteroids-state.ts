import { z } from 'zod';
import { PositionSchema } from '../../simulation/model/entity-components';

const Counter = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const AsteroidStateSchema = z
  .object({
    id: z.string().min(1),
    position: PositionSchema,
    scalePercent: z.number().finite().positive(),
    artType: z.number().int().positive(),
    spinDegreesPerTick: z.number().finite(),
    ageTicks: Counter,
    phase: z.enum(['drifting', 'latched', 'harvesting']),
    harvestFrame: z.number().int().positive().nullable(),
    /** Logical source-stage pixels captured at release; null outside harvesting. */
    stagePosition: PositionSchema.nullable(),
  })
  .strict()
  .readonly();
export type AsteroidState = z.infer<typeof AsteroidStateSchema>;

export const AsteroidsStateSchema = z
  .object({
    visitId: z.string().min(1),
    enteredTick: Counter,
    nextSerial: Counter,
    objects: z.array(AsteroidStateSchema).readonly(),
  })
  .strict()
  .readonly();
export type AsteroidsState = z.infer<typeof AsteroidsStateSchema>;
