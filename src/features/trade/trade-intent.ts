import type { AppStore } from '../../app/app-store';
import { getCurrentSessionState } from '../../app/session-guard';
import { selectSelectedWorldTarget } from '../../simulation/model/world-selectors';
import type { CargoTradeIntent, CargoTradeRefusal } from './cargo-transactions';
import type { CommodityMarketView } from './cargo-trade-view';
import type { PurchaseView } from './purchase-view';

/** Entity IDs can recur after a restart or restore, so the merchant identity
 * only authorizes a callback within the session that displayed it. */
export function createPurchaseIntent(
  store: AppStore,
  purchase: PurchaseView | null,
  sessionRevision: number
): (quantityTons: number) => void {
  return quantityTons => {
    if (!purchase) return;
    const state = getCurrentSessionState(store, 'game', sessionRevision);
    if (!state || state.world?.status !== 'active') return;
    const merchant = selectSelectedWorldTarget(state.world);
    if (
      !merchant ||
      merchant.kind !== 'npc-ship' ||
      merchant.id !== purchase.merchantEntityId ||
      merchant.location.systemId !== purchase.systemId
    )
      return;
    state.purchaseCargo(quantityTons);
  };
}

/** Bind a market action to the merchant and system that displayed it. The
 * store checks live stock and terms again when the action is dispatched. */
export function createCargoTradeIntent(store: AppStore, market: CommodityMarketView | null, sessionRevision: number) {
  return (intent: CargoTradeIntent): CargoTradeRefusal | null => {
    const state = getCurrentSessionState(store, 'game', sessionRevision);
    if (!state || !market || intent.merchantEntityId !== market.merchantEntityId || intent.systemId !== market.systemId)
      return 'unavailable';
    return state.tradeCargo(intent);
  };
}
