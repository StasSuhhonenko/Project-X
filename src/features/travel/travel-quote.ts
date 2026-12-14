/** Read-only destination estimate for the map and departure checks. */
import type { ShipDefinition } from '../../content/schemas/game-content';
import type { SystemDefinition } from '../../content/schemas/game-module';
import type { LifecycleDefinition } from '../../content/schemas/lifecycle-content';
import type { GameRules } from '../../simulation/contracts/game-rules';
import { devFreeze } from '../../simulation/dev-checks';
import { selectPlayerEntity, type WorldState } from '../../simulation/model/world-state';
import { resolveLocalRoute } from './local-routes';
import type { TravelRequest } from './travel-request';
import { TravelEstimateSchema, type TravelEstimate } from './travel-rules';

export type TravelQuote =
  | Readonly<{
      status: 'unavailable';
      destinationSystemId: number;
      reason: 'map-geometry-unavailable' | 'vessel-cannot-travel';
    }>
  | (TravelEstimate &
      Readonly<{
        status: 'estimated';
        destinationSystemId: number;
        routeEvidence: NonNullable<SystemDefinition['mapPosition']>['status'] | 'local';
      }>);

export interface TravelQuoteEnvironment {
  readonly lifecycle?: LifecycleDefinition | undefined;
  readonly systems: readonly SystemDefinition[];
  readonly vessel: ShipDefinition;
  readonly resourceIds: readonly string[];
  readonly rules: GameRules;
}

/** A null result means no selection; missing geometry is an explicit quote result. */
export function quoteSelectedTravel(
  world: WorldState,
  environment: TravelQuoteEnvironment,
  request: TravelRequest = { kind: 'selected-map' },
  acceptedAperture?: number
): TravelQuote | null {
  if (world.status !== 'active') return null;
  const local =
    request.kind === 'selected-map' ? null : resolveLocalRoute(world, environment, request, acceptedAperture);
  if (local && local.kind !== 'route') return null;
  const destinationId = local?.kind === 'route' ? local.destinationSystemId : world.selectedDestinationSystemId;
  if (destinationId === null) return null;
  const player = selectPlayerEntity(world);
  const origin = environment.systems.find(system => system.id === player.location.systemId);
  const destination = environment.systems.find(system => system.id === destinationId);
  if (!origin || !destination || (!local && origin.id === destination.id))
    throw new Error('Selected route does not resolve to distinct systems.');
  if (environment.vessel.fuelEfficiency <= 0)
    return devFreeze({
      status: 'unavailable',
      destinationSystemId: destination.id,
      reason: 'vessel-cannot-travel',
    });
  if (!local && (!origin.mapPosition || !destination.mapPosition))
    return devFreeze({
      status: 'unavailable',
      destinationSystemId: destination.id,
      reason: 'map-geometry-unavailable',
    });
  const estimate = TravelEstimateSchema.parse(
    environment.rules.estimateTravel(
      devFreeze({
        ...(local
          ? { routeKind: 'local' as const, origin: null, destination: null }
          : { routeKind: 'map' as const, origin: origin.mapPosition!, destination: destination.mapPosition! }),
        vessel: devFreeze({ fuelEfficiency: environment.vessel.fuelEfficiency }),
      })
    )
  );
  if (!environment.resourceIds.includes(estimate.fuelResourceId))
    throw new Error('Travel rule quoted an undeclared resource.');
  if (local) {
    if (estimate.durationDays !== 0 || estimate.advanceDays !== 0 || estimate.fuelUnits !== 0)
      throw Error('Local travel requires a zero estimate.');
    return devFreeze({ status: 'estimated', destinationSystemId: destination.id, routeEvidence: 'local', ...estimate });
  }
  const routeEvidence =
    origin.mapPosition!.status === 'provisional' || destination.mapPosition!.status === 'provisional'
      ? 'provisional'
      : origin.mapPosition!.status === 'verified' && destination.mapPosition!.status === 'verified'
        ? 'verified'
        : 'authored';
  return devFreeze({ status: 'estimated', destinationSystemId: destination.id, routeEvidence, ...estimate });
}
