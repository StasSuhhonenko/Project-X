/** Source-informed policies exercised through shared settlement and strict saves.
 * These probes establish the documented port behavior, not native Flash parity. */
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { selectCommodityMarketView } from '@engine/features/trade/cargo-trade-view';
import { settleCargoTrade } from '@engine/features/trade/cargo-transactions';
import type { CargoTransferContext } from '@engine/features/trade/trade-rules';
import { parseWorldState, selectPlayerEntity } from '@engine/simulation/model/world-state';
import { selectSelectedContactView } from '@engine/ui/contact-selector';
import { createContactReadModel } from '../features/contact/ui/contact-read-model';
import { createCargoMarket, planCargoTransfer, quoteResourceSale } from '../features/trade/cargo-rules';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { withSeededRunabout } from './seeded-runabout';

const terms = { goodsId: 'medical-supplies', label: 'Medical Supplies', currencyId: 'latinum', pricePerTon: 2 };
const context = (
  side: 'buy' | 'sell',
  kind: 'station' | 'npc-ship',
  cargo: CargoTransferContext['cargo'],
  quantityTons = 1
): CargoTransferContext => ({ side, kind, terms, cargo, quantityTons, slotCapacity: 10 });
const pod = (slot: number, tons: number) => ({ slot, goodsId: terms.goodsId, tons });
const game = createGameModule(withSeededRunabout(pack), rules);

describe('C6 source allocation and economics', () => {
  it('purchases one ton into every matching position and charges each position', () => {
    expect(planCargoTransfer(context('buy', 'station', [pod(0, 2), pod(7, 3)]))).toMatchObject({
      positions: [
        { slot: 0, tons: 1 },
        { slot: 7, tons: 1 },
      ],
      amount: 4,
    });
    expect(planCargoTransfer(context('buy', 'npc-ship', [pod(0, 2), pod(7, 3)], 3))).toMatchObject({
      positions: [
        { slot: 0, tons: 3 },
        { slot: 7, tons: 3 },
      ],
      amount: 12,
    });
  });

  it('uses the tenth position and refuses only when all ten distinct positions are occupied', () => {
    const cargo = Array.from({ length: 9 }, (_, slot) => ({ slot, goodsId: 'beer', tons: 1 }));
    expect(planCargoTransfer(context('buy', 'station', cargo))).toMatchObject({
      positions: [{ slot: 9, tons: 1 }],
      amount: 2,
    });
    expect(planCargoTransfer(context('buy', 'station', [...cargo, { slot: 9, goodsId: 'beer', tons: 1 }]))).toBeNull();
  });

  it('sells one ton per matching station position but drains each ship-sale position with its own triangular payout', () => {
    const cargo = [pod(0, 3), pod(8, 2)];
    expect(planCargoTransfer(context('sell', 'station', cargo))).toMatchObject({
      positions: [
        { slot: 0, tons: 1 },
        { slot: 8, tons: 1 },
      ],
      amount: 4,
    });
    // Three tons pay12, two pay6 at price2; the per-position counter resets.
    expect(planCargoTransfer(context('sell', 'npc-ship', cargo))).toMatchObject({
      positions: [
        { slot: 0, tons: 3 },
        { slot: 8, tons: 2 },
      ],
      amount: 18,
    });
    expect(planCargoTransfer(context('sell', 'station', []))).toBeNull();
  });

  it('checks the total multi-position purchase against capacity, funds and finite supply', () => {
    const store = createAppStore(game);
    store.getState().startGame('earth-officer');
    const initial = store.getState().world!,
      npc = initial.entities.find(entity => entity.kind === 'npc-ship')!;
    store.getState().selectTarget(npc.id);
    const world = store.getState().world!,
      player = selectPlayerEntity(world);
    const withCargo = (stockTons: number, latinum: number) =>
      parseWorldState({
        ...world,
        entities: world.entities.map(entity => {
          if (entity.id === npc.id && entity.kind === 'npc-ship')
            return { ...entity, tradeOffer: { ...terms, stockTons } };
          if (entity.id === player.id)
            return {
              ...player,
              inventory: { cargo: [pod(0, 2), pod(4, 3)], resources: { ...player.inventory.resources, latinum } },
            };
          return entity;
        }),
      });
    const intent = { merchantEntityId: npc.id, systemId: 1, side: 'buy' as const, row: 0, quantityTons: 2 };
    const settle = (world: ReturnType<typeof withCargo>, capacity = 100) =>
      settleCargoTrade(world, { slotCapacity: 10, cargoCapacityTons: capacity, plan: planCargoTransfer }, intent);
    const full = withCargo(8, 100),
      poor = withCargo(8, 6),
      stock = withCargo(3, 100);
    expect(settle(full, 8)).toEqual({ world: full, refusal: 'capacity' });
    expect(settle(poor)).toEqual({ world: poor, refusal: 'funds' });
    expect(settle(stock)).toEqual({ world: stock, refusal: 'stock' });
    const success = settle(full).world;
    expect(selectPlayerEntity(success).inventory.cargo).toEqual([pod(0, 4), pod(4, 5)]);
    expect(selectPlayerEntity(success).inventory.resources.latinum).toBe(92);
    const remaining = success.entities.find(entity => entity.kind === 'npc-ship')!;
    expect(remaining.tradeOffer?.stockTons).toBe(4);
  });
});

describe('C6 catalogue, generation and persistence', () => {
  it('keeps all43 source goods while random42 excludes the final Scotch entry', () => {
    expect(pack.commerce.goods).toHaveLength(43);
    expect(pack.commerce.goods[42]!.label).toBe('15 Yr Old Scotch');
    const system = game.definition.systems[0]!;
    Array.from({ length: 128 }, (_, seed) => {
      const market = createCargoMarket({ kind: 'npc-ship', definitionId: 5, system, seed, authoredSupply: null });
      expect(market).toEqual(
        createCargoMarket({ kind: 'npc-ship', definitionId: 5, system, seed, authoredSupply: null })
      );
      expect([market.supply!.goodsId, market.demand!.goodsId]).not.toContain(pack.commerce.goods[42]!.id);
      expect(market.supply!.stockTons).toBeGreaterThanOrEqual(2);
      expect(market.supply!.stockTons).toBeLessThanOrEqual(51);
      expect(market.demand!.pricePerTon).toBeLessThanOrEqual(20);
    });
    const station = createCargoMarket({ kind: 'station', definitionId: 76, system, seed: 7, authoredSupply: null });
    expect(station.rows).toHaveLength(8);
    expect(station.rows.every(row => row.pricePerTon >= 1 && row.pricePerTon <= 10)).toBe(true);
  });

  it('generates only authored station105 markets, captures seeds, and restores without advancing RNG', () => {
    const store = createAppStore(game);
    store.getState().startGame('earth-officer');
    const snapshot = store.getState().captureSaveSnapshot();
    snapshot.world.entities
      .filter(entity => entity.kind === 'station')
      .forEach(actor => {
        const authored = game.definition.systems[0]!.stations.find(station => station.id === actor.stationId)!;
        expect(actor.commodityMarket !== null).toBe(Boolean(authored.commodityMarketSlots?.length));
      });
    const npc = snapshot.world.entities.find(entity => entity.kind === 'npc-ship')!;
    expect(npc.tradeSeed).not.toBeNull();
    expect(npc.tradeOffer).toMatchObject({ goodsId: 'medical-supplies', stockTons: 8, pricePerTon: 3 });
    store.getState().selectTarget(npc.id);
    const market = selectCommodityMarketView(store.getState(), game)!;
    const contact = selectSelectedContactView(store.getState())!;
    const demand = market.rows.find(row => row.sell)!;
    expect(createContactReadModel(contact, game.definition, null, 'demand', market).texts.shiptext).toBe(
      `I am in the market for up to ${demand.advertisedTons} tons of ${demand.label}. If you have some I'll gladly buy them for ${demand.pricePerTon} bars per ton.`
    );
    const saved = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(saved)));
    expect(store.getState().captureSaveSnapshot()).toEqual(saved);
  });

  it('rejects forged demand terms before replacing the current session', () => {
    const store = createAppStore(game);
    store.getState().startGame('earth-officer');
    const snapshot = store.getState().captureSaveSnapshot(),
      before = store.getState();
    expect(() =>
      store.getState().restoreSaveSnapshot({
        ...snapshot,
        world: {
          ...snapshot.world,
          entities: snapshot.world.entities.map(entity =>
            entity.kind === 'npc-ship'
              ? { ...entity, tradeDemand: { ...entity.tradeDemand!, pricePerTon: 999 } }
              : entity
          ),
        },
      })
    ).toThrow();
    expect(store.getState()).toBe(before);
  });
});

describe('C6 separate resource-sale thresholds', () => {
  const system = game.definition.systems[0]!;
  const quote = (resourceId: string, balance: number, all = false) =>
    quoteResourceSale({
      resourceId,
      all,
      system,
      populationBillions: system.initialPopulationBillions,
      resources: { latinum: 100, [resourceId]: balance },
      playerPosition: system.planet.placement.position,
      cameraZoom: 1,
    });
  it('requires antimatter strictly above5 and always sells5', () => {
    expect(quote('antimatter', 5)).toBeNull();
    expect(quote('antimatter', 6)).toMatchObject({ quantityUnits: 5, amount: 5 });
    expect(quote('antimatter', 20, true)).toMatchObject({ quantityUnits: 5, amount: 5 });
  });
  it('requires deuranium at least10 before ordinary1-unit or Shift-all sale', () => {
    expect(quote('deuranium', 9)).toBeNull();
    expect(quote('deuranium', 9, true)).toBeNull();
    expect(quote('deuranium', 10)).toMatchObject({ quantityUnits: 1, amount: 1 });
    expect(quote('deuranium', 10, true)).toMatchObject({ quantityUnits: 10, amount: 10 });
  });
  it('does not grant resource sale away from the planet', () => {
    expect(
      quoteResourceSale({
        resourceId: 'antimatter',
        all: false,
        system,
        populationBillions: system.initialPopulationBillions,
        resources: { antimatter: 10, latinum: 0 },
        playerPosition: { x: 1e6, y: 1e6 },
        cameraZoom: 1,
      })
    ).toBeNull();
  });
});
