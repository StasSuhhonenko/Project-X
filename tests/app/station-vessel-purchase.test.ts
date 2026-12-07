/** One independent contrasting consumer: station refit costs25 credits,
 * preserves fuel and stops the ship, through the existing atomic operation. */
import { expect, it } from 'vitest';
import pack from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { selectVesselOffers } from '../../src/ui/vessel-purchase-view';

it('buys the independent station refit and restores its saved continuation', () => {
  const game = createGameModule(pack, rules),
    store = createAppStore(game);
  store.getState().startGame('surveyor');
  const station = store.getState().world!.entities.find(entity => entity.kind === 'station')!;
  store.getState().selectTarget(station.id);
  const offer = selectVesselOffers(store.getState(), game).find(offer => offer.intent.stationEntityId === station.id)!;
  expect(offer.intent.vesselDefinitionId).toBe(3);
  const next = store.getState().purchaseVessel(offer.intent)!;
  expect(selectPlayerEntity(next)).toMatchObject({
    definitionId: 3,
    inventory: { resources: { credits: 225, fuel: 20 } },
    motion: { speedPerFrame: 0 },
  });
  store.getState().finishVesselPurchase(next);
  store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot())));
  expect(store.getState().world).toEqual(next);
});
