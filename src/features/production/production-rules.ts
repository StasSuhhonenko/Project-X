import { z } from 'zod';
import { UInt32Schema } from '../../random/seeded-random';
import { ConstructedStationIdSchema } from '../../simulation/model/construction-state';
import { SystemIdSchema, UnsequencedNoticeSchema } from '../../simulation/model/entity-components';
import { OwnedShipIdSchema } from '../../simulation/model/fleet-state';
import { LifecycleRecordIdSchema, SystemStandingSchema } from '../../simulation/model/lifecycle-state';
import { OreYieldSchema } from './production-state';

const Finite = z.number().finite();
const StationRefSchema = z.discriminatedUnion('kind', [
  z
    .object({ kind: z.literal('authored'), id: LifecycleRecordIdSchema })
    .strict()
    .readonly(),
  z
    .object({ kind: z.literal('constructed'), id: ConstructedStationIdSchema })
    .strict()
    .readonly(),
]);
export const ArrivalEffectSchema = z
  .discriminatedUnion('kind', [
    z
      .object({
        kind: z.literal('completeStation'),
        stationId: ConstructedStationIdSchema,
        populationDelta: Finite,
        strengthDelta: Finite,
      })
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
    populationBillions: number | null;
    strength: number | null;
    attackerName: string | null;
    playerGoverned: boolean;
  }>[];
  readonly stations: readonly Readonly<{
    rowRef: ArrivalStationRef;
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
  readonly playerGovernmentId?: number;
  settleArrival(facts: ArrivalFacts): ArrivalOutcome;
}
