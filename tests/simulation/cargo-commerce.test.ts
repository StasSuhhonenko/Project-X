/** Commerce uses the independent module through the actual store/save boundary.
 * Focused policy probes exercise invalid outputs without exposing store setters. */
import { describe, expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { CargoPodsSchema, type CargoPods } from '../../src/features/cargo/cargo-state';
import {
  selectCargoHoldView,
  selectCommodityMarketView,
  selectResourceSalesView,
} from '../../src/features/trade/cargo-trade-view';
import { assessCargoTrade, settleCargoTrade, type CargoTradeIntent } from '../../src/features/trade/cargo-transactions';
import { createCargoTradeIntent } from '../../src/features/trade/trade-intent';
import { parseWorldState, selectPlayerEntity } from '../../src/simulation/model/world-state';
import { selectVesselOffers } from '../../src/ui/vessel-purchase-view';

function session() {
  const game = createGameModule(
    {
      ...demo,
      starts: demo.starts.map(start => ({
        ...start,
        npcSpawn: { shipDefinitionId: 1, governmentId: 1, encounterId: 'station-patrol', seed: 7 },
      })),
    },
    rules
  );
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  const station = store.getState().world!.entities.find(entity => entity.kind === 'station')!;
  const npc = store.getState().world!.entities.find(entity => entity.kind === 'npc-ship')!;
  store.getState().selectTarget(station.id);
  const trade = (side: 'buy' | 'sell', quantityTons = 1, merchantEntityId = station.id): CargoTradeIntent => ({
    merchantEntityId,
    systemId: 1,
    side,
    row: 0,
    quantityTons,
  });
  const cargo = (pods: CargoPods, credits = 250) => {
    const snapshot = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot({
      ...snapshot,
      world: {
        ...snapshot.world,
        entities: snapshot.world.entities.map(entity =>
          entity.kind === 'player-ship'
            ? {
                ...entity,
                inventory: {
                  ...entity.inventory,
                  cargo: pods,
                  resources: { ...entity.inventory.resources, credits },
                },
              }
            : entity
        ),
      },
    });
  };
  return { game, store, station, npc, trade, cargo };
}

describe('canonical occupied cargo positions', () => {
  it.each(
    [
      [{ slot: 0, goodsId: 'survey-crystals', tons: 0 }],
      [{ slot: 0, goodsId: 'survey-crystals', tons: -1 }],
      [{ slot: 0, goodsId: 'survey-crystals', tons: 1.5 }],
      [
        { slot: 0, goodsId: 'survey-crystals', tons: 1 },
        { slot: 0, goodsId: 'copper-filament', tons: 1 },
      ],
      [
        { slot: 1, goodsId: 'survey-crystals', tons: 1 },
        { slot: 0, goodsId: 'copper-filament', tons: 1 },
      ],
      [
        { slot: 0, goodsId: 'survey-crystals', tons: Number.MAX_SAFE_INTEGER },
        { slot: 1, goodsId: 'copper-filament', tons: 1 },
      ],
    ].map(pods => ({ pods }))
  )('rejects zero, fractional, duplicate, unsorted or unsafe positions: %j', ({ pods }) => {
    expect(CargoPodsSchema.safeParse(pods).success).toBe(false);
  });

  it('restores duplicate goods as independent positions and preserves a freed hole', () => {
    const { store, game, cargo, trade } = session();
    cargo([
      { slot: 0, goodsId: 'survey-crystals', tons: 1 },
      { slot: 2, goodsId: 'survey-crystals', tons: 2 },
    ]);
    expect(store.getState().tradeCargo(trade('sell'))).toBeNull();
    expect(selectPlayerEntity(store.getState().world!).inventory.cargo).toEqual([
      { slot: 2, goodsId: 'survey-crystals', tons: 2 },
    ]);
    const hold = selectCargoHoldView(store.getState(), game)!;
    expect(hold.positions.map(position => position.tons)).toEqual([0, 0, 2]);
    expect(Object.isFrozen(hold)).toBe(true);
    expect(Object.isFrozen(hold.positions)).toBe(true);
    expect(hold.positions.every(position => Object.isFrozen(position))).toBe(true);
    const saved = JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot()));
    store.getState().restoreSaveSnapshot(saved);
    expect(store.getState().captureSaveSnapshot()).toEqual(saved);
  });

  it.each(
    [[{ slot: 3, goodsId: 'survey-crystals', tons: 1 }], [{ slot: 0, goodsId: 'foreign-goods', tons: 1 }]].map(
      pods => ({ pods })
    )
  )('rejects foreign slot or commodity before any store publication: %j', ({ pods }) => {
    const { store, cargo } = session(),
      before = store.getState();
    expect(() => cargo(pods)).toThrow();
    expect(store.getState()).toBe(before);
  });
});

describe('live atomic commerce', () => {
  it('keeps malformed cargo refusals distinct from vessel intent validation errors', () => {
    const { store, game, trade } = session();
    const before = store.getState().world;
    const offer = selectVesselOffers(store.getState(), game)[0]!;
    expect(store.getState().tradeCargo({ ...trade('buy'), row: -1 })).toBe('unavailable');
    expect(() => store.getState().purchaseVessel({ ...offer.intent, vesselDefinitionId: -1 })).toThrow();
    expect(store.getState().world).toBe(before);
  });

  it('retains a destroyed world across commerce commands', () => {
    const { store, trade } = session();
    const snapshot = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot({
      ...snapshot,
      world: {
        ...snapshot.world,
        status: 'player-destroyed',
        entities: snapshot.world.entities.map(entity =>
          entity.kind === 'player-ship'
            ? { ...entity, condition: { ...entity.condition, hull: 0, repairing: false } }
            : entity
        ),
      },
    });
    const before = store.getState().world;
    expect(store.getState().tradeCargo(trade('buy'))).toBe('unavailable');
    expect(store.getState().sellResource({ resourceId: 'fuel', all: false })).toBe(false);
    store.getState().purchaseCargo(1);
    expect(store.getState().world).toBe(before);
  });

  it('quotes without RNG/time changes and commits the displayed station price once', () => {
    const { store, game, trade } = session(),
      before = store.getState().world!;
    const view = selectCommodityMarketView(store.getState(), game)!;
    const row = view.rows[0]!;
    const buy = row.buy!;
    expect([view, view.rows, row, buy, buy.intent].every(value => Object.isFrozen(value))).toBe(true);
    expect(selectCommodityMarketView(store.getState(), game)).toEqual(view);
    expect(store.getState().world).toBe(before);
    let publications = 0;
    const unsubscribe = store.subscribe(() => {
      publications += 1;
    });
    expect(store.getState().tradeCargo(trade('buy'))).toBeNull();
    unsubscribe();
    const after = store.getState().world!;
    expect(publications).toBe(1);
    expect(selectPlayerEntity(after).inventory).toEqual({
      cargo: [{ slot: 0, goodsId: 'survey-crystals', tons: 1 }],
      resources: { credits: 250 - view.rows[0]!.pricePerTon, fuel: 20 },
    });
    expect([after.tick, after.randomState]).toEqual([before.tick, before.randomState]);
    expect(store.getState().tradeCargo(trade('sell'))).toBeNull();
    expect(selectPlayerEntity(store.getState().world!).inventory.resources.credits).toBe(250);
  });

  it('refuses full positions, full tonnage, funds and invalid row/quantity with exact world retention', () => {
    const { store, cargo, trade } = session();
    cargo([
      { slot: 0, goodsId: 'copper-filament', tons: 1 },
      { slot: 1, goodsId: 'copper-filament', tons: 1 },
      { slot: 2, goodsId: 'copper-filament', tons: 1 },
    ]);
    const fullPositions = store.getState().world;
    expect(store.getState().tradeCargo(trade('buy'))).toBe('positions');
    expect(store.getState().world).toBe(fullPositions);
    cargo([{ slot: 0, goodsId: 'survey-crystals', tons: 12 }]);
    const full = store.getState().world;
    expect(store.getState().tradeCargo(trade('buy'))).toBe('capacity');
    expect(store.getState().world).toBe(full);
    cargo([], 0);
    const empty = store.getState().world;
    expect(store.getState().tradeCargo(trade('buy'))).toBe('funds');
    expect(store.getState().tradeCargo({ ...trade('buy'), row: 2 })).toBe('unavailable');
    expect(store.getState().tradeCargo(trade('buy', 2))).toBe('quantity');
    expect(store.getState().tradeCargo(trade('sell'))).toBe('positions');
    expect(store.getState().world).toBe(empty);
  });

  it('depletes finite ship supply and revalidates a retained callback after restore or selection change', () => {
    const { store, game, npc, station, trade } = session();
    store.getState().selectTarget(npc.id);
    const callback = createCargoTradeIntent(
      store,
      selectCommodityMarketView(store.getState(), game),
      store.getState().sessionRevision
    );
    const intent = trade('buy', 5, npc.id);
    expect(callback(intent)).toBeNull();
    const depleted = store.getState().world;
    expect(callback(trade('buy', 1, npc.id))).toBe('stock');
    expect(store.getState().world).toBe(depleted);
    store.getState().selectTarget(station.id);
    expect(callback(intent)).toBe('unavailable');
    store.getState().selectTarget(npc.id);
    store.getState().restoreSaveSnapshot(store.getState().captureSaveSnapshot());
    const restored = store.getState().world;
    expect(callback(intent)).toBe('unavailable');
    expect(store.getState().world).toBe(restored);
  });

  it('retains cargo and markets through travel/refit rollback and blocks transactions while pending', () => {
    const { store, game, trade } = session();
    expect(store.getState().tradeCargo(trade('buy'))).toBeNull();
    store.getState().selectDestination({ destinationSystemId: 2 });
    const before = store.getState().world!,
      saved = store.getState().captureSaveSnapshot();
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(selectPlayerEntity(arrival).inventory.cargo).toEqual(selectPlayerEntity(before).inventory.cargo);
    expect(store.getState().tradeCargo(trade('buy'))).toBe('unavailable');
    expect(store.getState().sellResource({ resourceId: 'fuel', all: false })).toBe(false);
    store.getState().rollbackFailedTravel(arrival);
    expect(store.getState().world).toBe(before);
    const intent = selectVesselOffers(store.getState(), game).find(
      offer => offer.intent.vesselDefinitionId === 3
    )!.intent;
    const replacement = store.getState().purchaseVessel(intent)!;
    expect(selectPlayerEntity(replacement).inventory.cargo).toEqual(selectPlayerEntity(before).inventory.cargo);
    expect(store.getState().tradeCargo(trade('buy'))).toBe('unavailable');
    store.getState().rollbackVesselPurchase(replacement);
    expect(store.getState().world).toBe(before);
    expect(store.getState().captureSaveSnapshot()).toEqual(saved);
    store.getState().restoreSaveSnapshot(saved);
    const retry = store.getState().travelToSelectedDestination()!;
    store.getState().finishTravel(retry);
    store.getState().restoreSaveSnapshot(store.getState().captureSaveSnapshot());
    expect(selectPlayerEntity(store.getState().world!).inventory.cargo).toEqual(
      selectPlayerEntity(before).inventory.cargo
    );
  });

  it.each(['seed', 'rows'] as const)('rejects forged station market %s atomically', field => {
    const { store, station, game } = session(),
      snapshot = store.getState().captureSaveSnapshot(),
      before = store.getState();
    const otherSeed = [0, 1000, 999999, 0xffffffff].find(
      seed =>
        game.rules.createCargoMarket!({
          kind: 'station',
          definitionId: station.definitionId,
          system: game.definition.systems[0]!,
          seed,
          authoredSupply: null,
        }).rows[0]!.pricePerTon !== station.commodityMarket!.rows[0]!.pricePerTon
    )!;
    expect(otherSeed).toBeDefined();
    const forged = {
      ...snapshot,
      world: {
        ...snapshot.world,
        entities: snapshot.world.entities.map(entity =>
          entity.id === station.id && entity.kind === 'station'
            ? {
                ...entity,
                commodityMarket: {
                  ...entity.commodityMarket!,
                  ...(field === 'seed'
                    ? { seed: otherSeed }
                    : { rows: entity.commodityMarket!.rows.map(row => ({ ...row, pricePerTon: 999 })) }),
                },
              }
            : entity
        ),
      },
    };
    expect(() => store.getState().restoreSaveSnapshot(forged)).toThrow();
    expect(store.getState()).toBe(before);
  });

  it('rejects unsafe policy payment and aggregate tonnage before settlement can throw', () => {
    const { store, trade } = session(),
      world = store.getState().world!;
    const environment = { slotCapacity: 3, cargoCapacityTons: Number.MAX_VALUE };
    const overflowing = parseWorldState({
      ...world,
      entities: world.entities.map(entity =>
        entity.kind === 'player-ship'
          ? {
              ...entity,
              inventory: {
                ...entity.inventory,
                cargo: [{ slot: 0, goodsId: 'survey-crystals', tons: Number.MAX_SAFE_INTEGER }],
              },
            }
          : entity
      ),
    });
    expect(assessCargoTrade(overflowing, environment, trade('buy')).refusal).toBe('overflow');
    const bad = { ...environment, plan: () => ({ positions: [{ slot: 0, tons: 1 }], amount: Infinity }) };
    expect(settleCargoTrade(world, bad, trade('buy'))).toEqual({ world, refusal: 'overflow' });
    const duplicate = {
      ...environment,
      plan: () => ({
        positions: [
          { slot: 0, tons: 1 },
          { slot: 0, tons: 1 },
        ],
        amount: 1,
      }),
    };
    expect(settleCargoTrade(world, duplicate, trade('buy'))).toEqual({ world, refusal: 'positions' });
  });

  it('uses independent linear resource exchange with fresh revalidation', () => {
    const { store, game } = session(),
      before = store.getState().world!;
    const sales = selectResourceSalesView(store.getState(), game)!;
    const fuel = sales.find(row => row.resourceId === 'fuel')!;
    expect(fuel.one).toMatchObject({ quantityUnits: 1, amount: 4 });
    expect(fuel.all).toMatchObject({ quantityUnits: 20, amount: 80 });
    expect([sales, fuel, fuel.one, fuel.all].every(value => Object.isFrozen(value))).toBe(true);
    expect(store.getState().sellResource({ resourceId: 'fuel', all: false })).toBe(true);
    expect(selectPlayerEntity(store.getState().world!).inventory.resources).toEqual({ fuel: 19, credits: 254 });
    expect(store.getState().sellResource({ resourceId: 'fuel', all: true })).toBe(true);
    expect(selectPlayerEntity(store.getState().world!).inventory.resources).toEqual({ fuel: 0, credits: 330 });
    const empty = store.getState().world;
    expect(store.getState().sellResource({ resourceId: 'fuel', all: false })).toBe(false);
    expect(store.getState().world).toBe(empty);
    expect(store.getState().world!.randomState).toBe(before.randomState);
  });
});
