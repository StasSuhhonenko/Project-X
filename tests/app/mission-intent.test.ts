import { describe, expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { createMissionIntents } from '../../src/features/missions/mission-intent';
import { selectMissionView } from '../../src/features/missions/mission-view';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { selectVesselOffers } from '../../src/ui/vessel-purchase-view';
import { missionSession } from '../fixtures/missions';

describe('mission presentation and publication', () => {
  it('rejects a prior allocated planet identity even if generation consumes no random draws', () => {
    const { store, game } = missionSession(
      {
        createVisitMissions: ({ seed, stationIds, system }) => ({
          planetOffer: {
            goodsId: 'survey-crystals',
            tons: 1,
            destinationSystemId: system.id,
            basePayPerTon: 1,
            hazardPayPerTon: 0,
            negotiated: false,
          },
          stationOffers: Object.fromEntries(stationIds.map(id => [id, null])),
          surfaceMissionIndex: 1,
          randomState: seed,
        }),
      },
      { createCargoMarket: context => ({ ...rules.createCargoMarket!(context), randomState: context.seed }) }
    );
    const before = selectMissionView(store.getState(), game)!;
    const intents = createMissionIntents(store, before, store.getState().sessionRevision);
    [4, 3].forEach(destinationSystemId => {
      store.getState().selectDestination({ destinationSystemId });
      const arrival = store.getState().travelToSelectedDestination()!;
      expect(arrival).not.toBeNull();
      store.getState().finishTravel(arrival);
    });
    expect(store.getState().world!.missions!.seed).toBe(before.seed);
    expect(intents.acceptContract(before.offers[0]!.ref)).toBe(false);
    expect(intents.transportToSurface()).toBe(false);
  });
  it('projects frozen independent facts and commits accept/delivery once per publication', () => {
    const { store, game } = missionSession();
    const view = selectMissionView(store.getState(), game)!;
    expect(Object.isFrozen(view)).toBe(true);
    expect(Object.isFrozen(view.offers[0]!.offer)).toBe(true);
    const intents = createMissionIntents(store, view, store.getState().sessionRevision);
    let publications = 0;
    const stop = store.subscribe(() => {
      publications += 1;
    });
    expect(intents.acceptContract(view.offers[0]!.ref)).toBe(true);
    expect(intents.acceptContract(view.offers[0]!.ref)).toBe(false);
    expect(intents.transportToSurface()).toBe(true);
    expect(publications).toBe(2);
    stop();
    expect(view.offers[0]!.offer.tons).toBe(6);
    expect(selectMissionView(store.getState(), game)!.contracts).toEqual([]);
  });
  it('rejects callbacks retained across restored sessions', () => {
    const { store, game } = missionSession();
    const view = selectMissionView(store.getState(), game)!,
      intents = createMissionIntents(store, view, store.getState().sessionRevision);
    store.getState().restoreSaveSnapshot(store.getState().captureSaveSnapshot());
    const before = store.getState().world;
    expect(intents.acceptContract(view.offers[0]!.ref)).toBe(false);
    expect(intents.negotiateContract(view.offers[1]!.ref)).toBe(false);
    expect(intents.transportToSurface()).toBe(false);
    expect(store.getState().world).toBe(before);
  });
  it('blocks mission actions during travel and refit, and restores the exact visit on rollback', () => {
    const { store, game, ref } = missionSession();
    const before = store.getState().world;
    const offer = selectVesselOffers(store.getState(), game)[0]!;
    const replacement = store.getState().purchaseVessel(offer.intent)!;
    expect(replacement).not.toBeNull();
    expect(store.getState().acceptContract(ref())).toBe(false);
    expect(store.getState().negotiateContract(ref('station'))).toBe(false);
    expect(store.getState().transportToSurface()).toBe(false);
    store.getState().rollbackVesselPurchase(replacement);
    expect(store.getState().world).toBe(before);
    store.getState().selectDestination({ destinationSystemId: 4 });
    const departure = store.getState().world!;
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(arrival).not.toBeNull();
    expect(store.getState().acceptContract(ref())).toBe(false);
    expect(store.getState().transportToSurface()).toBe(false);
    store.getState().rollbackFailedTravel(arrival);
    expect(store.getState().world).toBe(departure);
  });
  it('regenerates on re-entry and rejects the prior visit', () => {
    const { store, game, ref } = missionSession();
    const old = store.getState().world!.missions!,
      view = selectMissionView(store.getState(), game)!;
    const intents = createMissionIntents(store, view, store.getState().sessionRevision);
    expect(store.getState().acceptContract(ref())).toBe(true);
    [4, 3].forEach(destinationSystemId => {
      store.getState().selectDestination({ destinationSystemId });
      const arrival = store.getState().travelToSelectedDestination()!;
      expect(arrival).not.toBeNull();
      store.getState().finishTravel(arrival);
    });
    const next = store.getState().world!;
    expect(next.missions!.planetOffer).not.toBeNull();
    expect(next.missions!.seed).not.toBe(old.seed);
    expect(next.missions!.visitEntityId).not.toBe(old.visitEntityId);
    expect(intents.acceptContract(ref())).toBe(false);
    expect(intents.transportToSurface()).toBe(false);
    expect(selectPlayerEntity(next).inventory.cargo[0]!.contract).toEqual({ destinationSystemId: 3, payout: 18 });
  });
  it('runs the unmodified demo planet delivery and surface example through travel and reload', () => {
    const game = createGameModule(demo, rules),
      store = createAppStore(game);
    store.getState().startGame('paired-survey');
    const view = selectMissionView(store.getState(), game)!;
    expect(store.getState().acceptContract(view.offers[0]!.ref)).toBe(true);
    const before = selectPlayerEntity(store.getState().world!).inventory.resources.credits!;
    store.getState().selectDestination({ destinationSystemId: 3 });
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(arrival).not.toBeNull();
    store.getState().finishTravel(arrival);
    store.getState().restoreSaveSnapshot(store.getState().captureSaveSnapshot());
    expect(store.getState().transportToSurface()).toBe(true);
    expect(selectPlayerEntity(store.getState().world!).inventory.resources.credits).toBe(before + 18);
    expect(store.getState().world!.missions!.surfaceMissionIndex).toBe(1);
    expect(store.getState().transportToSurface()).toBe(true);
    expect(store.getState().world!.lifecycle.systemStanding.find(entry => entry.systemId === 3)!.value).toBe(6);
    expect(store.getState().transportToSurface()).toBe(true);
    expect(store.getState().world!.lifecycle.systemStanding.find(entry => entry.systemId === 3)!.value).toBe(6);
  });
});
