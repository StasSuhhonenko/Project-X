import { describe, expect, it } from 'vitest';
import { acceptContract, negotiateContract, transportToSurface } from '../../src/features/missions/missions';
import { createSaveSnapshot, parseSaveSnapshot } from '../../src/persistence/save-snapshot';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { selectVesselOffers } from '../../src/ui/vessel-purchase-view';
import { missionSession, withCargo } from '../fixtures/missions';

describe('mission save boundaries', () => {
  it('retains the once-per-offer negotiation latch after reload', () => {
    const { store, ref } = missionSession();
    expect(store.getState().negotiateContract(ref('station'))).toBe(true);
    store.getState().restoreSaveSnapshot(store.getState().captureSaveSnapshot());
    const before = store.getState().world;
    expect(store.getState().negotiateContract(ref('station'))).toBe(false);
    expect(store.getState().world).toBe(before);
  });
  it('restores realized offers, negotiated prices, cargo and consumed mission without rerolling', () => {
    const { world, game, ref } = missionSession();
    const negotiated = negotiateContract(world, game, ref('station'));
    const loaded = acceptContract(negotiated, game, ref());
    const paid = transportToSurface(loaded, game),
      consumed = transportToSurface(paid, game);
    const saved = createSaveSnapshot(consumed, 'lifecycle-survey', game);
    expect(parseSaveSnapshot(JSON.parse(JSON.stringify(saved)), game)).toEqual(saved);
    expect(saved.world.missions!.surfaceMissionIndex).toBe(0);
    expect(saved.world.missions!.stationOffers[ref('station').stationId!]!.negotiated).toBe(true);
    expect(saved.world.randomState).toBe(consumed.randomState);
  });
  it.each([
    { destinationSystemId: 999, payout: 1 },
    { destinationSystemId: 3, payout: -1 },
    { destinationSystemId: 3, payout: Number.MAX_SAFE_INTEGER + 1 },
    { destinationSystemId: 3, payout: 1.5 },
  ])('rejects a forged contract before replacing the active session: %j', contract => {
    const { world, store } = missionSession();
    const before = store.getState(),
      saved = before.captureSaveSnapshot();
    const input = {
      ...saved,
      world: {
        ...world,
        entities: world.entities.map(entity =>
          entity.kind === 'player-ship'
            ? {
                ...entity,
                inventory: { ...entity.inventory, cargo: [{ slot: 0, goodsId: 'survey-crystals', tons: 1, contract }] },
              }
            : entity
        ),
      },
    };
    expect(() => store.getState().restoreSaveSnapshot(input)).toThrow();
    expect(store.getState()).toBe(before);
  });
  it('rejects forged ordinary and negotiated offer prices', () => {
    const { world, game, ref } = missionSession();
    [world, negotiateContract(world, game, ref('station'))].forEach(candidate => {
      const saved = createSaveSnapshot(candidate, 'lifecycle-survey', game);
      const input = structuredClone(saved);
      const state = input.world.missions!;
      const id = ref('station').stationId!;
      const forged = {
        ...saved,
        world: {
          ...saved.world,
          missions: {
            ...state,
            stationOffers: { ...state.stationOffers, [id]: { ...state.stationOffers[id], basePayPerTon: 999 } },
          },
        },
      };
      expect(() => parseSaveSnapshot(forged, game)).toThrow();
    });
  });
  it('rejects missing visit state, forged pending index and seed-inconsistent planet offers', () => {
    const { store } = missionSession();
    const before = store.getState(),
      saved = before.captureSaveSnapshot(),
      missions = saved.world.missions!;
    [
      null,
      { ...missions, surfaceMissionIndex: 999 },
      { ...missions, planetOffer: { ...missions.planetOffer, tons: 999 } },
    ].forEach(state => {
      expect(() =>
        store.getState().restoreSaveSnapshot({ ...saved, world: { ...saved.world, missions: state } })
      ).toThrow();
      expect(store.getState()).toBe(before);
    });
  });
  it('rejects save version 11 before publication', () => {
    const { store } = missionSession(),
      before = store.getState();
    expect(() => before.restoreSaveSnapshot({ ...before.captureSaveSnapshot(), saveSchemaVersion: 11 })).toThrow();
    expect(store.getState()).toBe(before);
  });
  it('retains contract metadata through an ordinary refit and reload', () => {
    const { store, world, game } = missionSession();
    const loaded = withCargo(world, [
      { slot: 9, goodsId: 'survey-crystals', tons: 1, contract: { destinationSystemId: 4, payout: 8 } },
    ]);
    store.getState().restoreSaveSnapshot(createSaveSnapshot(loaded, 'lifecycle-survey', game));
    const offer = selectVesselOffers(store.getState(), game).find(
      offer => offer.intent.vesselDefinitionId !== selectPlayerEntity(loaded).definitionId
    )!;
    const refitted = store.getState().purchaseVessel(offer.intent)!;
    expect(refitted).not.toBeNull();
    store.getState().finishVesselPurchase(refitted);
    const saved = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(saved);
    expect(selectPlayerEntity(store.getState().world!).inventory.cargo).toEqual(
      selectPlayerEntity(loaded).inventory.cargo
    );
  });
});
