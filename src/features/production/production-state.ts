import { z } from 'zod';
import { SystemIdSchema } from '../../simulation/model/entity-components';

export const OreYieldSchema = z.number().int().nonnegative();

export const ProductionStateSchema = z
  .object({
    population: z
      .array(z.object({ systemId: SystemIdSchema, populationBillions: z.number().finite() }).strict().readonly())
      .readonly(),
    oreYield: OreYieldSchema,
  })
  .strict()
  .superRefine(({ population }, context) => {
    if (new Set(population.map(entry => entry.systemId)).size !== population.length)
      context.addIssue({ code: 'custom', path: ['population'], message: 'Population scopes must be unique.' });
  })
  .readonly();
export type ProductionState = z.infer<typeof ProductionStateSchema>;
