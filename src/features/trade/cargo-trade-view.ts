/** Copy the facts each trade panel displays so it can render and dispatch
 * actions without holding references to merchant actors or cargo pods. */
import type { AppStoreState } from '../../app/app-store';
import type { GameModule } from '../../content/game-module';
import { devFreeze } from '../../simulation/dev-checks';
import { selectPlayerEntity, selectSelectedWorldTarget } from '../../simulation/model/world-selectors';
import { totalCargoTons } from '../cargo/cargo-quantities';
import { assessCargoTrade, type CargoTradeIntent, type CargoTradeRefusal } from './cargo-transactions';
import { quoteResourceSale } from './resource-sale';
import type { ResourceSaleQuote } from './trade-rules';
import type { GoodsTerms } from './trade-state';

interface CommodityMarketAction {
  readonly intent: CargoTradeIntent;
  readonly refusal: CargoTradeRefusal | null;
  readonly quantityTons: number;
  readonly amount: number;
}

interface CommodityMarketRow extends GoodsTerms {
  readonly key: string;
  readonly stockTons: number | null;
  readonly advertisedTons: number | null;
  readonly buy: CommodityMarketAction | null;
  readonly buyStock: CommodityMarketAction | null;
  readonly sell: CommodityMarketAction | null;
}

export interface CommodityMarketView {
  readonly merchantEntityId: string;
  readonly merchantDefinitionId: number;
  readonly stationId: string | null;
  readonly kind: 'npc-ship' | 'station';
  readonly systemId: number;
  readonly rows: readonly CommodityMarketRow[];
}

interface CargoHoldPosition {
  readonly slot: number;
  readonly goodsId: string | null;
  readonly label: string;
  readonly tons: number;
}

export interface CargoHoldView {
  readonly capacityTons: number;
  readonly usedTons: number;
  readonly positions: readonly CargoHoldPosition[];
}

interface ResourceSaleRow {
  readonly resourceId: string;
  readonly label: string;
  readonly balance: number;
  readonly one: ResourceSaleQuote | null;
  readonly all: ResourceSaleQuote | null;
}

export type ResourceSalesView = readonly ResourceSaleRow[];

export function selectResourceSaleInputs(state: AppStoreState) {
  const world = state.world;
  if (!world) return null;
  const player = selectPlayerEntity(world);
  return {
    status: world.status,
    systemId: player.location.systemId,
    x: player.location.position.x,
    y: player.location.position.y,
    zoom: world.cameraZoom,
    resources: player.inventory.resources,
    repairing: player.condition.repairing,
    population: world.production?.population,
    noticeSequence: player.feedback.notice?.sequence,
  };
}

export function selectResourceSalesView(state: AppStoreState, game: GameModule): ResourceSalesView | null {
  if (!state.world || !game.rules.quoteResourceSale) return null;
  const world = state.world,
    player = selectPlayerEntity(world);
  return devFreeze(
    game.definition.resources.map(resource =>
      devFreeze({
        resourceId: resource.id,
        label: resource.label,
        balance: player.inventory.resources[resource.id] ?? 0,
        one: quoteResourceSale(world, game, { resourceId: resource.id, all: false }),
        all: quoteResourceSale(world, game, { resourceId: resource.id, all: true }),
      })
    )
  );
}

export function selectCommerceInputs(state: AppStoreState) {
  const world = state.world;
  if (!world || world.status !== 'active') return null;
  const merchant = selectSelectedWorldTarget(world),
    player = selectPlayerEntity(world);
  if (!merchant) return null;
  return {
    merchantEntityId: merchant.id,
    kind: merchant.kind,
    definitionId: merchant.definitionId,
    systemId: merchant.location.systemId,
    supply: merchant.kind === 'npc-ship' ? merchant.tradeOffer : null,
    demand: merchant.kind === 'npc-ship' ? merchant.tradeDemand : null,
    market: merchant.kind === 'station' ? merchant.commodityMarket : null,
    cargo: player.inventory.cargo,
    resources: player.inventory.resources,
    vesselId: player.definitionId,
    repairing: player.condition.repairing,
    noticeSequence: player.feedback.notice?.sequence,
  };
}

export function selectCargoHoldView(state: AppStoreState, game: GameModule): CargoHoldView | null {
  if (!state.world || !game.definition.commerce) return null;
  const player = selectPlayerEntity(state.world),
    config = game.definition.commerce;
  const vessel = game.catalog.getShipDefinition(player.definitionId);
  if (!vessel) return null;
  const positions = Array.from({ length: config.slotCapacity }, (_, slot) => {
    const pod = player.inventory.cargo.find(pod => pod.slot === slot);
    return devFreeze({
      slot,
      goodsId: pod?.goodsId ?? null,
      tons: pod?.tons ?? 0,
      label: config.goods.find(goods => goods.id === pod?.goodsId)?.label ?? '',
    });
  });
  return devFreeze({
    capacityTons: vessel.cargoCapacity,
    usedTons: totalCargoTons(player.inventory.cargo),
    positions: devFreeze(positions),
  });
}

export function selectCommodityMarketView(state: AppStoreState, game: GameModule): CommodityMarketView | null {
  const world = state.world,
    config = game.definition.commerce;
  if (!world || world.status !== 'active' || !config) return null;
  const merchant = selectSelectedWorldTarget(world),
    player = selectPlayerEntity(world);
  if (!merchant) return null;
  const vessel = game.catalog.getShipDefinition(player.definitionId);
  if (!vessel) return null;
  const action = (side: 'buy' | 'sell', row: number, quantityTons: number): CommodityMarketAction => {
    const intent: CargoTradeIntent = devFreeze({
      merchantEntityId: merchant.id,
      systemId: merchant.location.systemId,
      side,
      row,
      quantityTons,
    });
    const assessment = assessCargoTrade(
      world,
      {
        cargoCapacityTons: vessel.cargoCapacity,
        slotCapacity: config.slotCapacity,
        plan: game.rules.planCargoTransfer,
      },
      intent
    );
    return devFreeze({
      intent,
      refusal: assessment.refusal,
      quantityTons: assessment.quote?.quantityTons ?? 0,
      amount: assessment.quote?.amount ?? 0,
    });
  };
  const rows =
    merchant.kind === 'station'
      ? (merchant.commodityMarket?.rows.map((terms, row) => ({
          ...terms,
          key: `row-${row}`,
          stockTons: null,
          advertisedTons: null,
          buy: action('buy', row, 1),
          buyStock: null,
          sell: action('sell', row, 1),
        })) ?? [])
      : [
          ...(merchant.tradeOffer
            ? [
                {
                  ...merchant.tradeOffer,
                  key: 'ship-supply',
                  advertisedTons: merchant.tradeOffer.stockTons,
                  buy: action('buy', 0, 1),
                  buyStock: merchant.tradeOffer.stockTons > 0 ? action('buy', 0, merchant.tradeOffer.stockTons) : null,
                  sell: null,
                },
              ]
            : []),
          ...(merchant.tradeDemand
            ? [
                {
                  ...merchant.tradeDemand,
                  key: 'ship-demand',
                  stockTons: null,
                  buy: null,
                  buyStock: null,
                  sell: action('sell', 0, 1),
                },
              ]
            : []),
        ];
  if (rows.length === 0) return null;
  return devFreeze({
    merchantEntityId: merchant.id,
    merchantDefinitionId: merchant.definitionId,
    stationId: merchant.kind === 'station' ? merchant.stationId : null,
    kind: merchant.kind,
    systemId: merchant.location.systemId,
    rows: devFreeze(rows.map(row => devFreeze(row))),
  });
}
