/** Independent tender management at survey facilities with an unavailable stop. */
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import type { FleetManagementRules, FleetOrderRules } from '../../src/simulation/contracts/fleet-rules';
import { selectFleetView } from '../../src/ui/fleet-view';
import { createConstructionFixture } from './construction-module';
import { tenderFleetRules } from './fleet-module';

export const MANAGEMENT_TICKS = 3;
export const MISSION_IDS = ['sample', 'relay'] as const;
export const managementRules: FleetManagementRules = {
  declarations: { destinationSystemIds: [3, 82, 1, 2], departureTicks: MANAGEMENT_TICKS },
  opensManagement: context => context.stationDefinitionId === 2 && !context.targetsPlayer,
};
export const managementOrders: FleetOrderRules = {
  declaredOrders: [{ id: 'convoy', followsTravel: true }],
  declaredMissions: MISSION_IDS,
  resolveOrder: context => ({
    notice: null,
    writes: context.recipientEntityIds.map(entityId => ({
      entityId,
      orderId: context.commandId,
      alert: 'peaceful',
      targetEntityId: context.playerEntityId,
    })),
  }),
  canRecall: () => true,
};

export function createFleetManagementFixture(management: FleetManagementRules = managementRules, startId = 'surveyor') {
  const construction = createConstructionFixture({}, true, content => {
    content.starts.forEach(start => {
      start.systemStandingDefaults.find(standing => standing.systemId === 1)!.value = -3;
    });
  });
  const game = createGameModule(construction.definition, {
    ...construction.rules,
    // Keep departure tests independent of unrelated actor decisions.
    decideNpcCombat: () => null,
    fleet: { ...tenderFleetRules, orders: managementOrders, management },
  });
  const store = createAppStore(game);
  store.getState().startGame(startId);
  const world = () => store.getState().world!;
  const buy = () => {
    const offer = selectFleetView(store.getState(), game)!.acquisitionOffers.find(
      row => row.intent.vesselDefinitionId === 3 && !row.intent.stationEntityId
    )!;
    const purchase = store.getState().acquireFleetShip(offer.intent)!;
    store.getState().finishVesselPurchase(purchase);
    return world().fleet!.ships.at(-1)!;
  };
  const jump = (destinationSystemId: number) => {
    store.getState().selectDestination({ destinationSystemId });
    const arrival = store.getState().travelToSelectedDestination();
    if (!arrival) throw new Error('Fixture journey was refused.');
    store.getState().finishTravel(arrival);
    return arrival;
  };
  return { game, store, world, buy, jump };
}
