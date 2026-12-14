import type { GameModule } from '../../content/game-module';
import { devFreeze } from '../../simulation/dev-checks';
import type { CalendarDate, UnsequencedNotice } from '../../simulation/model/entity-components';
import { selectPlayerEntity, type WorldState } from '../../simulation/model/world-state';
import type { PlayerSpatialView } from '../../ui/player-spatial-view';
import { quoteSelectedTravel } from './travel-quote';
import type { TravelRequest } from './travel-request';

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
  readonly arrivalNotices?: readonly UnsequencedNotice[];
}

/** Snapshot only facts consumed by departure and supported arrival reports. */
export function createTravelPresentation(
  source: WorldState,
  arrival: WorldState,
  gameModule: GameModule,
  originSpatial: PlayerSpatialView | null,
  operationId: number,
  departureStartedAtMs: number,
  request: TravelRequest = { kind: 'selected-map' },
  acceptedAperture?: number
): TravelPresentationView {
  const player = selectPlayerEntity(source);
  const arrivedPlayer = selectPlayerEntity(arrival);
  const vessel = gameModule.catalog.getShipDefinition(player.definitionId);
  if (!vessel) throw new Error('Travel presentation vessel is unavailable.');
  const quote = quoteSelectedTravel(
    source,
    {
      vessel,
      systems: gameModule.definition.systems,
      rules: gameModule.rules,
      resourceIds: gameModule.definition.resources.map(resource => resource.id),
    },
    request,
    acceptedAperture
  );
  if (quote?.status !== 'estimated') throw new Error('Travel presentation requires an estimated route.');
  const notices = arrival.arrivalNotices;
  return devFreeze({
    operationId,
    departureStartedAtMs,
    originSystemId: player.location.systemId,
    destinationSystemId: arrivedPlayer.location.systemId,
    playerDefinitionId: player.definitionId,
    originSpatial,
    durationDays: quote.durationDays,
    advanceDays: quote.advanceDays,
    fuelResourceId: quote.fuelResourceId,
    // The departure quote records travel consumption even if arrival produces fuel.
    fuelUnits: quote.fuelUnits,
    arrivalDate: devFreeze({ ...arrival.date }),
    ...(notices ? { arrivalNotices: devFreeze(notices.map(notice => devFreeze({ ...notice }))) } : {}),
  });
}
