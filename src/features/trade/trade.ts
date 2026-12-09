/** One selected-merchant cargo purchase, independent of rendering and UI. */
import type { ShipDefinition } from '../../content/schemas/game-content';
import { devFreeze } from '../../simulation/dev-checks';
import type { WorldState } from '../../simulation/model/world-schema';
import { selectSelectedWorldTarget, selectWorldEntity } from '../../simulation/model/world-selectors';
import {
  assessCargoTrade,
  DEFAULT_CARGO_SLOT_CAPACITY,
  settleCargoTrade,
  type CargoTradeEnvironment,
} from './cargo-transactions';
import type { TradeOffer } from './trade-state';

/** Whole tons and the total price in the offer's currency. */
export type PurchaseQuote = Readonly<
  Pick<TradeOffer, 'goodsId' | 'label' | 'currencyId'> & { quantityTons: number; totalPrice: number }
>;
type PurchaseEnvironment = Omit<CargoTradeEnvironment, 'cargoCapacityTons'>;

/** Quotes and commits must judge the same hold, so both build it here. */
function purchaseEnvironment(cargoCapacityTons: number, environment?: PurchaseEnvironment): CargoTradeEnvironment {
  return {
    cargoCapacityTons,
    slotCapacity: environment?.slotCapacity ?? DEFAULT_CARGO_SLOT_CAPACITY,
    plan: environment?.plan,
  };
}

/** Quote only fully affordable, fully storable quantities; no partial transfer. */
export function quotePurchase(
  world: WorldState,
  vessel: ShipDefinition,
  quantityTons: number,
  environment?: PurchaseEnvironment
): PurchaseQuote | null {
  const target = selectSelectedWorldTarget(world);
  if (!target || target.kind !== 'npc-ship' || !target.tradeOffer) return null;
  const quote = assessCargoTrade(world, purchaseEnvironment(vessel.cargoCapacity, environment), {
    merchantEntityId: target.id,
    systemId: target.location.systemId,
    side: 'buy',
    row: 0,
    quantityTons,
  }).quote;
  if (!quote) return null;
  return devFreeze({
    goodsId: quote.terms.goodsId,
    label: quote.terms.label,
    quantityTons: quote.quantityTons,
    totalPrice: quote.amount,
    currencyId: quote.terms.currencyId,
  });
}

/** Recheck against current world state, then publish debit, cargo and stock together. */
export function purchaseCargo(
  world: WorldState,
  vessel: ShipDefinition,
  quantityTons: number,
  environment?: PurchaseEnvironment
): WorldState {
  if (!quotePurchase(world, vessel, quantityTons, environment)) return world;
  const target = selectSelectedWorldTarget(world);
  if (!target || target.kind !== 'npc-ship' || !target.tradeOffer) return world;
  return commitTradePurchase(world, target.id, quantityTons, vessel.cargoCapacity, environment);
}

/** An earlier quote cannot reserve stock or payment. The live settlement
 * checks the same quantity again before changing any world state. */
export function commitTradePurchase(
  world: WorldState,
  npcId: string,
  quantityTons: number,
  cargoCapacityTons: number,
  environment?: PurchaseEnvironment
): WorldState {
  const target = selectWorldEntity(world, npcId);
  if (!target) throw new Error('Purchase merchant is unavailable.');
  const result = settleCargoTrade(world, purchaseEnvironment(cargoCapacityTons, environment), {
    merchantEntityId: npcId,
    systemId: target.location.systemId,
    side: 'buy',
    row: 0,
    quantityTons,
  });
  if (result.refusal)
    throw new Error('Purchase is unavailable for the current merchant, quantity, capacity or balance.');
  return result.world;
}
