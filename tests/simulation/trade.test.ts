/** Independent merchant fixture exercises the same engine transaction boundary. */
import { describe, expect, it } from 'vitest';
import demoDefinition from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { commitTradePurchase, purchaseCargo, quotePurchase } from '../../src/features/trade/trade';
import { parseWorldState } from '../../src/simulation/model/world-schema';
import { selectPlayerEntity, selectSelectedWorldTarget } from '../../src/simulation/model/world-state';

function merchantSession(stockTons = 5, pricePerTon = 12, cargoCapacity = 12) {
  const authored = structuredClone(demoDefinition) as unknown as Record<string, any>;
  authored.content.entityDefinitions[0].cargoCapacity = cargoCapacity;
  authored.starts[0].npcSpawn = {
    shipDefinitionId: 1,
    governmentId: 1,
    encounterId: 'station-patrol',
    seed: 7,
    tradeOffer: { goodsId: 'survey-crystals', label: 'Survey Crystals', stockTons, pricePerTon, currencyId: 'credits' },
  };
  const module = createGameModule(authored, rules);
  const store = createAppStore(module);
  store.getState().startGame('surveyor');
  store.getState().selectTarget('entity-4');
  return { store, vessel: module.catalog.getShipDefinition(1)! };
}

describe('selected merchant purchase', () => {
  it('rejects exhausted notice counters before restore, quotation or payment', () => {
    const { store, vessel } = merchantSession();
    const before = store.getState().world!;
    const save = store.getState().captureSaveSnapshot();
    const world = parseWorldState({
      ...before,
      entities: before.entities.map(entity =>
        entity.kind === 'player-ship'
          ? {
              ...entity,
              feedback: {
                ...entity.feedback,
                notice: {
                  sequence: Number.MAX_SAFE_INTEGER,
                  code: 'cargo-trade',
                  message: 'Previous trade',
                },
              },
            }
          : entity
      ),
    });
    expect(() => store.getState().restoreSaveSnapshot({ ...save, world })).toThrow('notice sequence is exhausted');
    expect(store.getState().world).toBe(before);
    expect(quotePurchase(world, vessel, 1)).toBeNull();
    expect(purchaseCargo(world, vessel, 1)).toBe(world);
  });

  it('keeps a trade at the last usable notice sequence saveable', () => {
    const { store } = merchantSession();
    store.getState().purchaseCargo(1);
    const snapshot = structuredClone(store.getState().captureSaveSnapshot());
    const notice = selectPlayerEntity(snapshot.world).feedback.notice!;
    Object.assign(notice, { sequence: Number.MAX_SAFE_INTEGER - 1 });
    store.getState().restoreSaveSnapshot(snapshot);
    store.getState().purchaseCargo(1);
    const saved = store.getState().captureSaveSnapshot();
    expect(selectPlayerEntity(saved.world).feedback.notice?.sequence).toBe(1);
    expect(selectPlayerEntity(saved.world).inventory.cargo[0]?.tons).toBe(2);
  });

  it('rechecks a displayed quote against depleted stock at the commit boundary', () => {
    const { store, vessel } = merchantSession(3);
    const quoted = quotePurchase(store.getState().world!, vessel, 3)!;
    store.getState().purchaseCargo(2);
    const current = store.getState().world!;
    expect(() => commitTradePurchase(current, 'entity-4', quoted.quantityTons, vessel.cargoCapacity)).toThrow(
      'Purchase is unavailable'
    );
    expect(store.getState().world).toBe(current);
    expect(quotePurchase(current, vessel, quoted.quantityTons)).toBeNull();
  });
  it('rejects a merchant offer with an undeclared currency at the content boundary', () => {
    const authored = structuredClone(demoDefinition) as unknown as Record<string, any>;
    authored.starts[0].npcSpawn = {
      shipDefinitionId: 1,
      governmentId: 1,
      encounterId: 'station-patrol',
      seed: 7,
      tradeOffer: {
        goodsId: 'survey-crystals',
        label: 'Survey Crystals',
        stockTons: 5,
        pricePerTon: 12,
        currencyId: 'unknown',
      },
    };
    expect(() => createGameModule(authored, rules)).toThrow();
  });

  it('commits currency, cargo and stock once, with a deterministic replay checkpoint', () => {
    const { store, vessel } = merchantSession();
    const before = store.getState().world!;
    expect(quotePurchase(before, vessel, 3)?.totalPrice).toBe(36);
    store.getState().purchaseCargo(3);
    const after = store.getState().world!;
    expect(selectPlayerEntity(after).inventory).toEqual({
      resources: { credits: 214, fuel: 20 },
      cargo: [{ slot: 0, goodsId: 'survey-crystals', tons: 3 }],
    });
    expect(selectSelectedWorldTarget(after)?.kind).toBe('npc-ship');
    const merchant = after.entities.find(entity => entity.id === 'entity-4');
    expect(merchant?.kind === 'npc-ship' ? merchant.tradeOffer?.stockTons : null).toBe(2);
    expect(after.tick).toBe(before.tick);
    expect(() => ((selectPlayerEntity(after).inventory.cargo[0] as { tons: number }).tons = 9)).toThrow();
  });

  it('rejects invalid quantity, insufficient funds, stock, capacity and missing selection without publishing state', () => {
    const { store } = merchantSession();
    const initial = store.getState().world!;
    [0, -1, 1.5, Number.NaN, 6, 13, 21].forEach(quantity => {
      store.getState().purchaseCargo(quantity);
      expect(store.getState().world).toBe(initial);
    });
    store.getState().purchaseCargo(5);
    const depleted = store.getState().world!;
    store.getState().purchaseCargo(1);
    expect(store.getState().world).toBe(depleted);
    store.getState().selectTarget(null);
    const unselected = store.getState().world!;
    store.getState().purchaseCargo(1);
    expect(store.getState().world).toBe(unselected);
  });

  it('independently rejects capacity and affordability, including after prior purchases', () => {
    const capacity = merchantSession(20, 1, 3).store;
    capacity.getState().purchaseCargo(3);
    const full = capacity.getState().world!;
    capacity.getState().purchaseCargo(1);
    expect(capacity.getState().world).toBe(full);
    const funds = merchantSession(20, 100, 12).store;
    const before = funds.getState().world!;
    funds.getState().purchaseCargo(3);
    expect(funds.getState().world).toBe(before);
  });
});
