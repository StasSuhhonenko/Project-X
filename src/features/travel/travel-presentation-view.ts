import { z } from 'zod';
import type { GameModule } from '../../content/game-module';
import type { CalendarDate, UnsequencedNotice } from '../../simulation/model/entity-components';
import { selectPlayerEntity, type WorldState } from '../../simulation/model/world-state';
import { PlayerSpatialViewSchema, type PlayerSpatialView } from '../../ui/player-spatial-view';
import { quoteSelectedTravel } from './travel-quote';

export const TravelPresentationOptionsSchema = z
  .object({
    /** Minimum visible departure time. Asset loading may take longer. */
    departureDurationMs: z.number().finite().nonnegative().max(60_000),
    /** Authored actor overlay replaces only the normal player, retaining the world. */
    hidePlayerDuringDeparture: z.boolean().optional(),
  })
  .strict()
  .readonly();
export type TravelPresentationOptions = z.infer<typeof TravelPresentationOptionsSchema>;

/** The host supplies these journey facts across system remounts. */
export interface TravelPresentationView {
  readonly operationId: number;
  /** Monotonic start time in milliseconds, shared across world views. */
  readonly departureStartedAtMs: number;
  readonly originSystemId: number;
  readonly destinationSystemId: number;
  readonly playerDefinitionId: number;
  readonly originSpatial: PlayerSpatialView | null;
  readonly durationDays: number;
  readonly advanceDays: number;
  readonly fuelResourceId: string;
  readonly fuelUnits: number;
  readonly arrivalDate: CalendarDate;
  readonly completionNotices?: readonly UnsequencedNotice[];
}

/** Snapshot only facts consumed by departure and supported arrival reports. */
export function createTravelPresentation(
  source: WorldState,
  arrival: WorldState,
  gameModule: GameModule,
  originSpatial: PlayerSpatialView | null,
  operationId: number,
  departureStartedAtMs: number
): TravelPresentationView {
  const player = selectPlayerEntity(source);
  const arrivedPlayer = selectPlayerEntity(arrival);
  const vessel = gameModule.catalog.getShipDefinition(player.definitionId);
  if (!vessel) throw new Error('Travel presentation vessel is unavailable.');
  const quote = quoteSelectedTravel(source, {
    vessel,
    systems: gameModule.definition.systems,
    rules: gameModule.rules,
    resourceIds: gameModule.definition.resources.map(resource => resource.id),
  });
  if (quote?.status !== 'estimated') throw new Error('Travel presentation requires an estimated route.');
  const fuelUnits =
    player.inventory.resources[quote.fuelResourceId]! - arrivedPlayer.inventory.resources[quote.fuelResourceId]!;
  if (!Number.isFinite(fuelUnits) || fuelUnits < 0) throw new Error('Travel presentation requires a valid fuel debit.');
  const notices = arrival.constructionArrivalNotices;
  return Object.freeze({
    operationId,
    departureStartedAtMs,
    originSystemId: player.location.systemId,
    destinationSystemId: arrivedPlayer.location.systemId,
    playerDefinitionId: player.definitionId,
    originSpatial: originSpatial === null ? null : PlayerSpatialViewSchema.parse(originSpatial),
    durationDays: quote.durationDays,
    advanceDays: quote.advanceDays,
    fuelResourceId: quote.fuelResourceId,
    fuelUnits,
    arrivalDate: Object.freeze({ ...arrival.date }),
    ...(notices ? { completionNotices: Object.freeze(notices.map(notice => Object.freeze({ ...notice }))) } : {}),
  });
}
