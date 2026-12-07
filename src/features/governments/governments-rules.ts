import { z } from 'zod';
import type { ShipDefinition } from '../../content/schemas/game-content';
import { UInt32Schema } from '../../random/seeded-random';
import { GeneratedStationSchema } from '../../simulation/contracts/construction-rules';
import { VesselReplacementSchema } from '../../simulation/contracts/vessel-replacement';
import {
  NoticeMessageSchema,
  type PlayerMotionComponent,
  type Position,
} from '../../simulation/model/entity-components';
import { SystemStandingSchema } from '../../simulation/model/lifecycle-state';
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
  readonly additionalSystems?: readonly Readonly<{
    id: number;
    governmentId: number | null;
    opposingGovernmentId: number | null;
  }>[];
  classifyEntry(facts: GovernmentEntryFacts): number;
  colonise?(facts: ColonisationFacts): ColonisationDecision | null;
  crown?(facts: CrowningFacts): CrowningDecision | null;
  victory?(facts: VictoryFacts): VictoryDecision | null;
}

export interface GovernmentScanFacts {
  readonly systemId: number;
  readonly playerGovernmentName: string | null;
  /** Current spatial and additional government facts, in ascending identity order. */
  readonly systems: readonly Readonly<{
    systemId: number;
    governmentId: number | null;
    opposingGovernmentId: number | null;
    classificationId: number | null;
  }>[];
  readonly standing: readonly Readonly<{ systemId: number; value: number }>[];
  readonly governments: readonly Readonly<{ id: number; name: string }>[];
}
export type CrowningFacts = GovernmentScanFacts;

export interface VictoryFacts extends GovernmentScanFacts {
  readonly player: Readonly<{
    definitionId: number;
    position: Position;
    rotationDegrees: number;
    motion: PlayerMotionComponent;
    /** Current cargo in tons. */
    cargoTons: number;
  }>;
  readonly planetPosition: Position;
  readonly cameraZoom: number;
  readonly vessels: readonly ShipDefinition[];
}

export const CrowningDecisionSchema = z
  .object({
    assignment: GovernmentAssignmentSchema,
    standing: SystemStandingSchema,
    progression: ProgressionDeltaSchema,
    notice: NoticeMessageSchema,
  })
  .strict()
  .readonly();
export type CrowningDecision = z.infer<typeof CrowningDecisionSchema>;

export const VictoryDecisionSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('award'),
      governmentId: z.number().int().positive(),
      notice: NoticeMessageSchema,
      refit: VesselReplacementSchema.nullable(),
    })
    .strict()
    .readonly(),
  z
    .object({ kind: z.literal('refuse'), notice: NoticeMessageSchema })
    .strict()
    .readonly(),
]);
export type VictoryDecision = z.infer<typeof VictoryDecisionSchema>;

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
    outcome: z.enum(['notice', 'claimed']),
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
