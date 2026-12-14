import { z } from 'zod';
import { UInt32Schema } from '../../random/seeded-random';
import { GeneratedStationSchema } from '../../simulation/contracts/construction-rules';
import { ConstructedStationIdSchema } from '../../simulation/model/construction-state';
import { SystemIdSchema, UnsequencedNoticeSchema } from '../../simulation/model/entity-components';
import { OwnedShipIdSchema } from '../../simulation/model/fleet-state';
import { LifecycleRecordIdSchema, SystemStandingSchema } from '../../simulation/model/lifecycle-state';
import type { GovernmentCensusEntry } from '../governments/governments';
import { GovernmentAssignmentSchema } from '../governments/governments-state';
import { OreYieldSchema } from './production-state';

const Finite = z.number().finite();
const CompletionRefSchema = z.discriminatedUnion('kind', [
  z
    .object({ kind: z.literal('constructed'), id: ConstructedStationIdSchema })
    .strict()
    .readonly(),
  z
    .object({ kind: z.literal('generated'), ref: z.string().min(1) })
    .strict()
    .readonly(),
]);
const StationRefSchema = z.discriminatedUnion('kind', [
  z
    .object({ kind: z.literal('authored'), id: LifecycleRecordIdSchema })
    .strict()
    .readonly(),
  ...CompletionRefSchema.options,
]);
export const ArrivalEffectSchema = z
  .discriminatedUnion('kind', [
    z
      .object({
        kind: z.literal('completeStation'),
        rowRef: CompletionRefSchema,
        populationDelta: Finite,
        strengthDelta: Finite,
      })
      .strict(),
    z.object({ kind: z.literal('assignGovernment'), assignment: GovernmentAssignmentSchema }).strict(),
    z.object({ kind: z.literal('initializePopulation'), systemId: SystemIdSchema }).strict(),
    z.object({ kind: z.literal('setPopulation'), systemId: SystemIdSchema, value: Finite }).strict(),
    GeneratedStationSchema.unwrap()
      .extend({ kind: z.literal('generateStation'), systemId: SystemIdSchema, ref: z.string().min(1) })
      .strict(),
    z.object({ kind: z.literal('adjustPopulation'), systemId: SystemIdSchema, amount: Finite }).strict(),
    z.object({ kind: z.literal('setStrength'), systemId: SystemIdSchema, value: Finite }).strict(),
    z.object({ kind: z.literal('adjustStrength'), systemId: SystemIdSchema, amount: Finite }).strict(),
    z.object({ kind: z.literal('destroyStation'), rowRef: StationRefSchema }).strict(),
    z.object({ kind: z.literal('setOreYield'), tons: OreYieldSchema }).strict(),
    z
      .object({ kind: z.literal('adjustResource'), resourceId: z.string().regex(/^[a-z][a-z0-9-]*$/), amount: Finite })
      .strict(),
    z.object({ kind: z.literal('relocateShip'), shipId: OwnedShipIdSchema, systemId: SystemIdSchema }).strict(),
    z.object({ kind: z.literal('removeShip'), shipId: OwnedShipIdSchema }).strict(),
    z.object({ kind: z.literal('notice'), notice: UnsequencedNoticeSchema }).strict(),
  ])
  .readonly();
export const ArrivalOutcomeSchema = z
  .object({
    effects: z.array(ArrivalEffectSchema).readonly(),
    randomState: UInt32Schema,
  })
  .strict()
  .readonly();

export type ArrivalEffect = z.infer<typeof ArrivalEffectSchema>;
export type ArrivalOutcome = z.infer<typeof ArrivalOutcomeSchema>;
export type ArrivalStationRef = z.infer<typeof StationRefSchema>;

export interface ArrivalFacts {
  readonly originSystemId: number;
  readonly destinationSystemId: number;
  readonly durationDays: number;
  readonly advanceDays: number;
  readonly randomState: number;
  readonly oreYield: number;
  readonly resources: Readonly<Record<string, number>>;
  readonly systems: readonly Readonly<{
    systemId: number;
    name: string;
    /** Population has been initialized by entry or remote discovery. */
    entered: boolean;
    populationBillions: number | null;
    strength: number | null;
    governmentId: number | null;
    opposingGovernmentId: number | null;
    classificationId: number | null;
  }>[];
  readonly governmentCensus: readonly GovernmentCensusEntry[];
  readonly governments: readonly Readonly<{ id: number; name: string }>[];
  readonly playerGovernmentName: string | null;
  readonly structures: readonly Readonly<{
    id: number;
    constructionScale: number;
    populationChangeBillions: number;
    planetStrengthChange: number;
  }>[];
  readonly stations: readonly Readonly<{
    rowRef: Exclude<ArrivalStationRef, { kind: 'generated' }>;
    systemId: number;
    name: string;
    destructionGroup: string;
  }>[];
  readonly completions: readonly Readonly<{
    stationId: string;
    structureId: number;
    systemId: number;
    name: string;
    populationDelta: number;
    strengthDelta: number;
  }>[];
  readonly fleet: readonly Readonly<{
    shipId: string;
    name: string;
    systemId: number | null;
    missionId: string | null;
    maintenanceCost: number;
    cargoCapacity: number;
  }>[];
  readonly standingAt: readonly z.infer<typeof SystemStandingSchema>[];
}

export interface ProductionRules {
  settleArrival(facts: ArrivalFacts): ArrivalOutcome;
}
