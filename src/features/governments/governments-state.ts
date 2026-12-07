import { z } from 'zod';
import { SystemIdSchema } from '../../simulation/model/entity-components';

export const GovernmentAssignmentSchema = z
  .object({
    systemId: SystemIdSchema,
    governmentId: z.number().int().positive().nullable().optional(),
    opposingGovernmentId: z.number().int().positive().nullable().optional(),
    classificationId: z.number().int().positive().optional(),
  })
  .strict()
  .readonly();
export type GovernmentAssignment = z.infer<typeof GovernmentAssignmentSchema>;

/** These identities own government facts without granting spatial access. */
export const AdditionalGovernmentSystemsSchema = z
  .array(
    z
      .object({
        id: SystemIdSchema,
        governmentId: z.number().int().positive().nullable(),
        opposingGovernmentId: z.number().int().positive().nullable(),
      })
      .strict()
      .readonly()
  )
  .superRefine((systems, context) => {
    if (new Set(systems.map(row => row.id)).size !== systems.length)
      context.addIssue({ code: 'custom', message: 'Additional government system identities must be unique.' });
  })
  .readonly();

export const GovernmentVictorySchema = z.object({ governmentId: z.number().int().positive() }).strict().readonly();

export const GovernmentsStateSchema = z
  .array(GovernmentAssignmentSchema)
  .superRefine((records, context) => {
    if (new Set(records.map(row => row.systemId)).size !== records.length)
      context.addIssue({ code: 'custom', message: 'Government systems must be unique.' });
  })
  .readonly();
export type GovernmentsState = z.infer<typeof GovernmentsStateSchema>;

export const GovernmentDeclarationsSchema = z
  .array(z.number().int().positive())
  .min(1)
  .superRefine((ids, context) => {
    if (new Set(ids).size !== ids.length)
      context.addIssue({ code: 'custom', message: 'Classification identities must be unique.' });
  })
  .readonly();
