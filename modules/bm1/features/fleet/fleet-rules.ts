/** BM1 Fleet purchase/revisit/sale policy. The engine owns authenticated offers,
 * validated prices, payment, IDs, actor construction and atomic publication.
 * Source: Symbol-3-83473.as; Page-1-25841.as:483–512;
 * Symbol-3-104666.as:22–40. No Self trade-in or player refit occurs here. */
import { nextRandomInteger } from '@engine/random/seeded-random';
import type { FleetManagementRules, FleetRules } from '@engine/simulation/contracts/fleet-rules';
import { devFreeze } from '@engine/simulation/dev-checks';
import { sourceStageToWorld } from '../../world/source-geometry';
import { NPC_DEPARTURE_TICKS } from '../combat/npc-combat-rules';
import { selectRawShipName, type SourceDraw } from '../population/createship';
import { fleetOrders } from './fleet-order-rules';

/** Station definition routed to communication type 25 (Page-1-25841.as:1020–1025). */
const SUBSPACE_COMM_STATION_DEFINITION_ID = 89;

/** First stop and forward wrap target (Symbol-3-90192.as:1–7). */
const FIRST_FLEET_DESTINATION_SYSTEM_ID = 1;
/** Last stop and backward wrap target (Symbol-3-89876.as:1–7). */
const LAST_FLEET_DESTINATION_SYSTEM_ID = 50;

/** Subspace Comm roster policy. The engine authenticates live stations and settles roster changes. */
export const fleetManagement: FleetManagementRules = devFreeze<FleetManagementRules>({
  declarations: devFreeze({
    // Keep every source stop, including 33 and 47. The engine checks which stops have spatial systems.
    destinationSystemIds: devFreeze(
      Array.from(
        { length: LAST_FLEET_DESTINATION_SYSTEM_ID - FIRST_FLEET_DESTINATION_SYSTEM_ID + 1 },
        (_, index) => FIRST_FLEET_DESTINATION_SYSTEM_ID + index
      )
    ),
    departureTicks: NPC_DEPARTURE_TICKS,
  }),
  opensManagement(context) {
    // Type 85 hails route to travel and are excluded from the source station branch
    // (Page-1-25841.as:990–994,1020–1025). Only type 89 reaches management, irrespective of ownership or standing.
    return context.stationDefinitionId === SUBSPACE_COMM_STATION_DEFINITION_ID && !context.targetsPlayer;
  },
});

/** Both creation paths share exactly four position draws, in source operand
 * order. Stage pixels are converted through the authoritative camera inverse.
 * createalliedship never sets rotation; use the unrotated clip default (0°). */
function placeShip(context: Parameters<FleetRules['placeOwnedShip']>[0], draw: SourceDraw) {
  const x = 298 + draw(200) - draw(200);
  const y = 195 + draw(200) - draw(200);
  return {
    position: sourceStageToWorld({ x, y }, context.playerPosition, context.cameraZoom),
    rotationDegrees: 0,
  };
}

/** One adapter for the existing deterministic world stream; purchasing draws a
 * raw name before placement, while revisiting must never reroll the name. */
function worldDraws(initialState: number) {
  let randomState = initialState;
  return {
    draw: (bound: number) => {
      const step = nextRandomInteger(randomState, bound);
      randomState = step.state;
      return step.value;
    },
    state: () => randomState,
  };
}

export const fleet: FleetRules = devFreeze<FleetRules>({
  orders: fleetOrders,
  management: fleetManagement,
  ownedGovernmentId: 16,
  evaluateAcquisition(context) {
    // Null means no installed market adjustment: source priceadjust contributes
    // zero. Unlike Self, Fleet pays the full hull price, with no trade-in.
    const amount =
      context.localGovernmentId === 16
        ? context.vessel.basePrice / 4
        : context.vessel.basePrice + (context.marketAdjustment ?? 0);
    const resourceId = context.localGovernmentId === 16 ? 'deuranium' : 'latinum';
    const price = { resourceId, amount };
    // Source uses the same latinum refusal even for empire deuranium payment.
    if ((context.resources[resourceId] ?? 0) < amount)
      return { price, refusal: 'You do not have enough latinum to buy this ship.' };
    // Original scans systems 1..51. Both ownership and population are current
    // facts, so newly acquired systems immediately contribute to staffing.
    const population = context.empire
      .filter(system => system.systemId >= 1 && system.systemId <= 51 && system.governmentId === 16)
      .reduce((total, system) => total + system.populationBillions, 0);
    if (1 + context.ownedShipCount > 10 + population * 10)
      return { price, refusal: 'You do not have a sufficient population in your empire to staff another ship.' };
    // Size×15 standing is the existing inquiry/preview gate, shared with Self
    // through hasVesselPurchaseStanding; it is not a Fleet release-body check.
    return { price, refusal: null };
  },
  createOwnedShip(context) {
    const stream = worldDraws(context.randomState);
    const name = selectRawShipName(stream.draw);
    const placement = placeShip({ ...context, name }, stream.draw);
    // Source root myrace is ambiguous; the agreed fleet identity uses null.
    return { name, raceId: null, ...placement, randomState: stream.state() };
  },
  placeOwnedShip(context) {
    const stream = worldDraws(context.randomState);
    const placement = placeShip(context, stream.draw);
    return { ...placement, randomState: stream.state() };
  },
  quoteRelease(context) {
    return { resourceId: 'latinum', credit: context.vessel.basePrice, releasedGovernmentId: 12 };
  },
});
