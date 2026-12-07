/** Exercise the selected module's real sun decoration through travel and refit.
 * Texture loading and canvas creation are the only simulated renderer steps. */
import { expect, it, vi } from 'vitest';
import pack from '../../modules/bm1/public/game/module.json';
import spatialPack from '../../modules/bm1/public/game/spatial.json';
import { rules } from '../../modules/bm1/rules';
import { createSpatialPresentation } from '../../modules/bm1/shell/spatial-presentation';
import { createAppStore } from '../../src/app/app-store';
import { createScenePreparation } from '../../src/app/scene-preparation';
import { createTravelLifecycle } from '../../src/app/travel-lifecycle';
import { createVesselPurchaseLifecycle } from '../../src/app/vessel-purchase-lifecycle';
import { createGameModule } from '../../src/content/game-module';
import { createPixiSceneDefinition } from '../../src/rendering/pixi/configuration';
import { createPixiGameView } from '../../src/rendering/pixi/pixi-game-view';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { selectVesselOffers } from '../../src/ui/vessel-purchase-view';

const assets = vi.hoisted(() => ({ load: vi.fn<(path: string) => Promise<void>>(), unload: vi.fn() }));
vi.mock('pixi.js', () => ({ Assets: assets }));
vi.mock('../../src/rendering/pixi/pixi-game-view', () => ({
  createPixiGameView: vi.fn(async () => ({ render: vi.fn(), reset: vi.fn(), destroy: vi.fn() })),
}));

it('keeps the Earth sun at the same coordinates across a failed Vulcan preload and a Runabout refit', async () => {
  const content = structuredClone(pack);
  content.starts[0]!.player.resources.antimatter = 6;
  const game = createGameModule(content, rules);
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  const spatialDefinition = createPixiSceneDefinition(game.definition, spatialPack);
  const vulcan = game.definition.systems.find(system => system.id === 12)!;
  const texture = spatialDefinition.visuals.planets.find(visual => visual.visualTypeId === vulcan.planet.visualTypeId)!;
  const failedTexture = '/game/' + texture.image;
  assets.load.mockImplementation(async path => {
    if (path === failedTexture) throw new Error('Simulated Vulcan texture failure.');
  });
  const spatial = createSpatialPresentation(spatialDefinition);
  let draw = 0;
  const scenes = createScenePreparation(spatial, store.getState, () => ++draw);
  const travel = createTravelLifecycle(store, game, { departureDurationMs: 0 }, vi.fn(), scenes);
  const vessel = createVesselPurchaseLifecycle(store, game, vi.fn(), scenes.prepare);
  const openView = async () => {
    const lease = await scenes.acquire(store.getState().world!);
    const view = await lease.owner.attach({
      host: {} as HTMLElement,
      source: store,
      intents: { activate: vi.fn(), selectTarget: vi.fn() },
    });
    return () => {
      view.dispose();
      lease.release();
    };
  };
  const closeOrigin = await openView();
  store.getState().selectDestination({ destinationSystemId: 12 });
  const origin = store.getState().world;
  travel.depart();
  await vi.waitFor(() => expect(travel.getSnapshot().error).toContain('Simulated Vulcan texture failure'));
  expect(store.getState().world).toBe(origin);

  const runabout = selectVesselOffers(store.getState(), game).find(offer => offer.intent.vesselDefinitionId === 7)!;
  vessel.purchase(runabout.intent);
  await vi.waitFor(() => expect(vessel.getSnapshot().viewRevision).toBe(1));
  expect(selectPlayerEntity(store.getState().world!).definitionId).toBe(7);
  closeOrigin();
  const closeRefit = await openView();
  vessel.onViewReady(7);
  const layers = vi.mocked(createPixiGameView).mock.calls.map(call => call[3]!.parallaxLayers!);
  expect(layers).toHaveLength(2);
  expect(layers[0]).toHaveLength(1);
  expect(layers[1]).toEqual(layers[0]);

  closeRefit();
  travel.dispose();
  vessel.dispose();
  scenes.cancel();
  spatial.dispose();
});
