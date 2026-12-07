import { z } from 'zod';
import { UInt32Schema } from '../../random/seeded-random';
import { GeneratedStationSchema } from '../../simulation/contracts/construction-rules';
import { NoticeMessageSchema } from '../../simulation/model/entity-components';
import { ProgressionDeltaSchema } from '../../simulation/model/progression-state';
import { GovernmentAssignmentSchema } from './governments-state';

export interface GovernmentEntryFacts {
  readonly systemId: number;
  readonly governmentId: number | null;
  readonly opposingGovernmentId: number | null;
  readonly standing: number | null;
  /** Current population in billions. */
  readonly populationBillions: number;
  readonly strength: number;
}

export interface GovernmentRules {
  readonly classificationIds: readonly number[];
  classifyEntry(facts: GovernmentEntryFacts): number;
  colonise?(facts: ColonisationFacts): ColonisationDecision | null;
}

export interface ColonisationFacts extends GovernmentEntryFacts {
  readonly randomState: number;
  readonly governments: readonly Readonly<{ id: number; name: string }>[];
  readonly structures: readonly Readonly<{ id: number; constructionScale: number }>[];
  readonly overlapsPlanet: boolean;
  readonly deliveryDisposition: 'none' | 'surface' | 'orbital';
  readonly experience: Readonly<Record<string, number>>;
  readonly technologyWeaponIds: readonly number[];
  readonly classificationId: number | null;
}

export const ColonisationDecisionSchema = z
  .object({
    notice: NoticeMessageSchema,
    randomState: UInt32Schema,
    effects: z
      .array(
        z.discriminatedUnion('kind', [
          z.object({ kind: z.literal('assignGovernment'), assignment: GovernmentAssignmentSchema }).strict(),
          z.object({ kind: z.literal('setPopulation'), value: z.number().finite() }).strict(),
          z.object({ kind: z.literal('setStrength'), value: z.number().finite() }).strict(),
          z.object({ kind: z.literal('setStanding'), value: z.number().finite() }).strict(),
          z.object({ kind: z.literal('progression'), delta: ProgressionDeltaSchema }).strict(),
          GeneratedStationSchema.unwrap()
            .extend({ kind: z.literal('generateStation') })
            .strict(),
        ])
      )
      .readonly(),
  })
  .strict()
  .readonly();
export type ColonisationDecision = z.infer<typeof ColonisationDecisionSchema>;
