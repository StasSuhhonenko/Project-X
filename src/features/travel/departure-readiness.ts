/** Read-only departure validation shared by UI projection and atomic travel. */
import { z } from 'zod';
import { devFreeze } from '../../simulation/dev-checks';
import { selectPlayerEntity, type WorldState } from '../../simulation/model/world-state';
import { quoteSelectedTravel, type TravelQuote, type TravelQuoteEnvironment } from './travel-quote';
import type { TravelRequest } from './travel-request';

export type DepartureStatus =
  | Extract<TravelQuote, { status: 'unavailable' }>['reason']
  | 'no-destination'
  | 'repairing'
  | 'fuel-unavailable'
  | 'insufficient-fuel'
  | 'rule-refused'
  | 'ready';

/** Does not advance calendars, allocate entities or create an arrival world. */
export function assessSelectedDeparture(
  world: WorldState,
  environment: TravelQuoteEnvironment,
  request: TravelRequest = { kind: 'selected-map' },
  acceptedAperture?: number
): Readonly<{
  status: DepartureStatus;
  quote: TravelQuote | null;
  fuelBalance: number | null;
}> {
  if (world.status !== 'active') return devFreeze({ status: 'no-destination', quote: null, fuelBalance: null });
  const player = selectPlayerEntity(world);
  if (player.condition.repairing) return devFreeze({ status: 'repairing', quote: null, fuelBalance: null });
  const quote = quoteSelectedTravel(world, environment, request, acceptedAperture);
  const result = (status: DepartureStatus, fuelBalance: number | null = null) =>
    devFreeze({ status, quote, fuelBalance });
  if (!quote) return result('no-destination');
  if (quote.status === 'unavailable') return result(quote.reason);
  const balance = player.inventory.resources[quote.fuelResourceId] ?? null;
  if (balance === null) return result('fuel-unavailable');
  if (balance < quote.fuelUnits) return result('insufficient-fuel', balance);
  const origin = environment.systems.find(system => system.id === player.location.systemId);
  const destination = environment.systems.find(system => system.id === quote.destinationSystemId);
  if (!origin || !destination) throw new Error('Quoted route definitions disappeared.');
  if (request.kind === 'selected-map' && (!origin.mapPosition || !destination.mapPosition))
    throw new Error('Quoted route geometry disappeared.');
  const approved = z.boolean().parse(
    environment.rules.canDepart(
      devFreeze({
        progression: world.progression,
        destinationSystemId: destination.id,
        ...(request.kind === 'selected-map'
          ? { routeKind: 'map' as const, origin: origin.mapPosition!, destination: destination.mapPosition! }
          : { routeKind: 'local' as const, origin: null, destination: null }),
        estimate: devFreeze({
          durationDays: quote.durationDays,
          advanceDays: quote.advanceDays,
          fuelResourceId: quote.fuelResourceId,
          fuelUnits: quote.fuelUnits,
        }),
        fuelBalance: balance,
        fuelEfficiency: environment.vessel.fuelEfficiency,
      })
    )
  );
  return result(approved ? 'ready' : 'rule-refused', balance);
}
