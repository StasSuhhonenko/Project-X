/** Station stock joins and atomic player ship trade-ins. Test fixtures deliberately
 * fund/authorize the captain through save validation; production has no setter. */
import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createVesselPurchaseLifecycle } from '@engine/app/vessel-purchase-lifecycle';
import { createGameModule } from '@engine/content/game-module';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import { selectVesselOffers } from '@engine/ui/vessel-purchase-view';
import pack from '../../public/game/module.json';
import { rules } from '../../rules';

const game = createGameModule(pack, rules);
function setup(stationId: string, standing = 1000) {
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  const save = structuredClone(store.getState().captureSaveSnapshot());
  const station = save.world.entities.find(entity => entity.kind === 'station' && entity.stationId === stationId)!;
  store.getState().restoreSaveSnapshot({
    ...save,
    world: {
      ...save.world,
      selectedTargetEntityId: station.id,
      lifecycle: {
        ...save.world.lifecycle,
        systemStanding: save.world.lifecycle.systemStanding.map(row =>
          row.systemId === 1 ? { ...row, value: standing } : row
        ),
      },
      entities: save.world.entities.map(entity =>
        entity.kind !== 'player-ship'
          ? entity
          : {
              ...entity,
              inventory: { ...entity.inventory, resources: { ...entity.inventory.resources, latinum: 1000000 } },
            }
      ),
    },
  });
  const offers = selectVesselOffers(store.getState(), game).filter(
    offer => offer.intent.stationEntityId === station.id
  );
  return { store, station, offers };
}

describe('Station vessel offers', () => {
  it('validates station offer length, ship references and positional exclusivity at content boundaries', () => {
    const invalid = [[7], [9999, null, null, null, null, null], [70, null, null, null, null, null]];
    invalid.forEach(shipOffers => {
      const input = structuredClone(pack);
      input.systems[0]!.stations[0]!.shipOffers = shipOffers;
      expect(() => createGameModule(input, rules)).toThrow();
    });
    const input = structuredClone(pack);
    input.systems[0]!.stations[0]!.equipmentOffers = [1, null, null, null, null, null];
    input.systems[0]!.stations[0]!.shipOffers = [7, null, null, null, null, null];
    expect(() => createGameModule(input, rules)).toThrow('Conflicting station offer positions');
  });
  it('preserves exact six-position McKinley, Utopia and Stardock source slots', () => {
    const stations = game.definition.systems.find(system => system.id === 1)!.stations;
    expect(stations.find(station => station.name === 'McKinley')!.shipOffers).toEqual([1, 5, 6, 7, 34, 36]);
    expect(stations.find(station => station.name === 'Utopia Planitia')!.shipOffers).toEqual([36, 37, 38, 35, 33, 2]);
    expect(stations.find(station => station.name === 'Stardock Alpha')!.shipOffers).toEqual([
      null,
      null,
      null,
      null,
      38,
      null,
    ]);
  });
  it.each([
    ['earth-6', 7],
    ['earth-5', 2],
    ['earth-stardock-alpha', 38],
  ] as const)('purchases ship %s/%s once and saves/reloads the complete continuation', (stationId, vesselId) => {
    const { store, offers } = setup(stationId);
    const offer = offers.find(offer => offer.intent.vesselDefinitionId === vesselId)!;
    const before = store.getState().world!;
    const next = store.getState().purchaseVessel(offer.intent)!;
    expect(next).not.toBeNull();
    expect(selectPlayerEntity(next).definitionId).toBe(vesselId);
    expect(next.entities.filter(entity => entity.kind !== 'player-ship')).toEqual(
      before.entities.filter(entity => entity.kind !== 'player-ship')
    );
    expect(next.lifecycle).toEqual(before.lifecycle);
    expect(store.getState().purchaseVessel(offer.intent)).toBeNull();
    store.getState().finishVesselPurchase(next);
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot())));
    expect(store.getState().world).toEqual(next);
  });
  it('refuses a planet-only ship, wrong station, changed selection and restored-session intents', () => {
    const { store, offers } = setup('earth-5');
    const intent = offers[0]!.intent;
    const before = store.getState().world;
    // Ship7 is sold by Earth and McKinley, but not by Utopia.
    expect(store.getState().purchaseVessel({ ...intent, vesselDefinitionId: 7 })).toBeNull();
    expect(store.getState().purchaseVessel({ ...intent, stationEntityId: 'entity-9999' })).toBeNull();
    expect(store.getState().world).toBe(before);
    store.getState().selectTarget(null);
    expect(store.getState().purchaseVessel(intent)).toBeNull();
    const save = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(save);
    expect(store.getState().purchaseVessel(intent)).toBeNull();
  });
  it('keeps station type23 available when the planet is outside type21 bounds', () => {
    const { store, offers } = setup('earth-6');
    const save = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot({
      ...save,
      world: {
        ...save.world,
        entities: save.world.entities.map(entity =>
          entity.kind !== 'player-ship'
            ? entity
            : {
                ...entity,
                location: { ...entity.location, position: { x: 100000, y: 100000 } },
              }
        ),
      },
    });
    const current = selectVesselOffers(store.getState(), game);
    const station = current.find(
      offer =>
        offer.intent.stationEntityId === offers[0]!.intent.stationEntityId && offer.intent.vesselDefinitionId === 7
    )!;
    const planet = current.find(offer => !offer.intent.stationEntityId && offer.intent.vesselDefinitionId === 7)!;
    expect(station.approval).not.toBeNull();
    expect(planet.approval).toBeNull();
    expect(store.getState().purchaseVessel(station.intent)).not.toBeNull();
  });
  it('rechecks prestige at the atomic boundary', () => {
    const { store, offers } = setup('earth-6', 0);
    const offer = offers.find(offer => offer.intent.vesselDefinitionId === 7)!;
    const before = store.getState().world;
    expect(offer.approval).toBeNull();
    expect(store.getState().purchaseVessel(offer.intent)).toBeNull();
    expect(store.getState().world).toBe(before);
  });
  it('uses the same scene preflight and rejects a station intent after selection changes', async () => {
    const { store, offers } = setup('earth-6');
    let ready!: () => void;
    const load = vi.fn(
      () =>
        new Promise<void>(resolve => {
          ready = resolve;
        })
    );
    const lifecycle = createVesselPurchaseLifecycle(store, game, () => {}, load);
    lifecycle.purchase(offers.find(offer => offer.intent.vesselDefinitionId === 7)!.intent);
    expect(load).toHaveBeenCalledOnce();
    store.getState().selectTarget(null);
    const before = store.getState().world;
    ready();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(store.getState().world).toBe(before);
    expect(lifecycle.isBusy()).toBe(false);
    lifecycle.dispose();
  });
});
