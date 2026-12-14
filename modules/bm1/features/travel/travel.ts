/** BM1 map quote policy recovered from Symbol 3 map and Page 1 travel handlers. */
import type { TravelEstimate } from '@engine/features/travel/travel-rules';
import type { TravelDepartureContext, TravelEstimateContext } from '@engine/simulation/contracts/game-rules';
import { devFreeze } from '@engine/simulation/dev-checks';
import { getTravelRestriction } from './travel-restrictions';

const MAP_UNITS_PER_DAY = 5; // Page-1-25841.as initializes `_root.maxwarp` to 5.

/** The map displays raw duration; departure later floors days and fuel use. */
export function estimateTravel(context: TravelEstimateContext): TravelEstimate {
  if (context.routeKind === 'local')
    return devFreeze({ durationDays: 0, advanceDays: 0, fuelResourceId: 'antimatter', fuelUnits: 0 });
  const distance =
    Math.abs(context.origin.x - context.destination.x) + Math.abs(context.origin.y - context.destination.y);
  const durationDays = distance / MAP_UNITS_PER_DAY;
  const departureDays = Math.floor(durationDays);
  const fuelUnits = Math.floor(departureDays / context.vessel.fuelEfficiency / 3);
  return devFreeze({ durationDays, advanceDays: departureDays, fuelResourceId: 'antimatter', fuelUnits });
}

/** Preserve `gotosystem()`'s both-axes guard and `mapclick()`'s strict fuel test. */
export function canDepart(context: TravelDepartureContext): boolean {
  if (getTravelRestriction(context.destinationSystemId, context.progression?.experience.navigation)) return false;
  if (
    context.routeKind !== 'local' &&
    (context.origin.x === context.destination.x || context.origin.y === context.destination.y)
  )
    return false;
  return context.estimate.advanceDays < context.fuelBalance * 2 * context.fuelEfficiency;
}
