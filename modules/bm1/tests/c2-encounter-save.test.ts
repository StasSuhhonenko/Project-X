/** Module integration for the shared authored encounter/offer restore guards.
 * Actual paid source commands establish death and purchase legality. */
import { describe, expect, it } from 'vitest';
import { createAppStore, type AppStore } from '@engine/app/app-store';
import type { SaveSnapshot } from '@engine/persistence/save-snapshot';
import type { NpcShipEntity } from '@engine/simulation/model/world-state';
import { createFundedEarthGame, destroyThroughCommands } from './c2f-acceptance-pilot';

const game = createFundedEarthGame();
const encounter = (snapshot: SaveSnapshot) =>
  snapshot.world.entities.find(
    (entity): entity is NpcShipEntity =>
      entity.kind === 'npc-ship' && entity.generation === null && entity.encounter === null
  )!;
function create() {
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  return store;
}
function rejects(store: AppStore, input: unknown) {
  const before = store.getState();
  let count = 0;
  const unsubscribe = store.subscribe(() => {
    count += 1;
  });
  try {
    expect(() => store.getState().restoreSaveSnapshot(input)).toThrow();
  } finally {
    unsubscribe();
  }
  expect(count).toBe(0);
  expect(store.getState()).toBe(before);
}

describe('C2 source encounter and merchant save consistency', () => {
  it('rejects duplicate source encounters and every immutable offer edit without publication', () => {
    const store = create(),
      snapshot = store.getState().captureSaveSnapshot(),
      npc = encounter(snapshot);
    rejects(store, {
      ...snapshot,
      world: {
        ...snapshot.world,
        nextEntitySequence: snapshot.world.nextEntitySequence + 1,
        entities: [...snapshot.world.entities, { ...npc, id: `entity-${snapshot.world.nextEntitySequence}` }],
      },
    });
    [
      { goodsId: 'replacement' },
      { label: 'Replacement' },
      { pricePerTon: npc.tradeOffer!.pricePerTon + 1 },
      { currencyId: 'antimatter' },
      { stockTons: npc.tradeOffer!.stockTons + 1 },
    ].forEach(change => {
      rejects(store, {
        ...snapshot,
        world: {
          ...snapshot.world,
          entities: snapshot.world.entities.map(entity =>
            entity.id === npc.id ? { ...npc, tradeOffer: { ...npc.tradeOffer!, ...change } } : entity
          ),
        },
      });
    });
    const before = structuredClone(snapshot);
    store.getState().restoreSaveSnapshot(snapshot);
    expect(store.getState().captureSaveSnapshot()).toEqual(before);
  });

  it('retains actual partial stock across save/reload and accepts zero after paid source merchant death', () => {
    const store = create(),
      initial = store.getState().captureSaveSnapshot(),
      npc = encounter(initial);
    store.getState().selectTarget(npc.id);
    store.getState().purchaseCargo(1);
    const purchased = store.getState().captureSaveSnapshot();
    expect(encounter(purchased).tradeOffer!.stockTons).toBe(npc.tradeOffer!.stockTons - 1);
    store.getState().restoreSaveSnapshot(purchased);
    expect(store.getState().captureSaveSnapshot()).toEqual(purchased);
    destroyThroughCommands(store, game, npc.id);
    const dead = store.getState().captureSaveSnapshot();
    expect(
      dead.world.entities.some(
        entity => entity.kind === 'npc-ship' && entity.generation === null && entity.encounter === null
      )
    ).toBe(false);
    store.getState().restoreSaveSnapshot(dead);
    expect(store.getState().captureSaveSnapshot()).toEqual(dead);
    [10, 1].forEach(destinationSystemId => {
      store.getState().selectDestination({ destinationSystemId });
      const arrival = store.getState().travelToSelectedDestination()!;
      expect(arrival).not.toBeNull();
      store.getState().finishTravel(arrival);
      const snapshot = store.getState().captureSaveSnapshot();
      store.getState().restoreSaveSnapshot(snapshot);
      expect(
        snapshot.world.entities.some(
          entity => entity.kind === 'npc-ship' && entity.generation === null && entity.encounter === null
        )
      ).toBe(false);
    });
  }, 60000);
});
