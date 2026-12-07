/** Regression for the Epsilon fleet-purchase freeze: a committed scene must
 * already hold textures for every ship a command can add without remounting it
 * (planet and station offers, owned roster ships). Previously a fleet ship whose
 * art the live view lacked threw during the purchase publication and left the
 * world locked. The browser flow was reproduced against a production build. */
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { createPixiSceneDefinition } from '@engine/rendering/pixi/configuration';
import { sceneAssetPaths } from '@engine/rendering/pixi/scene-asset-paths';
import type { WorldState } from '@engine/simulation/model/world-state';
import pack from '../public/game/module.json';
import spatial from '../public/game/spatial.json';
import { rules } from '../rules';

const game = createGameModule(pack, rules);
const definition = createPixiSceneDefinition(game.definition, spatial);
const image = (id: number) => definition.visuals.entities.find(item => item.entityDefinitionId === id)?.image;

/** Re-home the player only for path inventory; no world rule is exercised. */
function relocate(world: WorldState, systemId: number): WorldState {
  return {
    ...world,
    entities: world.entities.map(entity =>
      entity.id === world.playerEntityId ? { ...entity, location: { ...entity.location, systemId } } : entity
    ),
  } as WorldState;
}

describe('scene preload covers acquirable ships', () => {
  // 2026-11-25 browser crash: a boarded ship's self-destruct in a system with no
  // authored stations (such as Epsilon) spawned a strength replacement whose art
  // the committed view lacked ("Committed scene actor has no preloaded visual").
  it('preloads every lifecycle replacement, including in systems without authored stations', () => {
    const store = createAppStore(game);
    store.getState().startGame('earth-officer');
    const world = store.getState().world!;
    const lifecycle = game.definition.lifecycle!;
    const homes = new Set(lifecycle.stationRecords.map(record => record.homeSystemId));
    const stationless = lifecycle.strengthSystemIds.filter(id => !homes.has(id));
    expect(stationless).toContain(8);
    const spawnImages = lifecycle.spawnShipDefinitionIds.map(image);
    game.definition.systems.forEach(system => {
      const paths = sceneAssetPaths(relocate(world, system.id), definition);
      spawnImages.forEach(path => expect(paths).toContain(path));
    });
  });

  it('preloads every Epsilon offer before any purchase', () => {
    const store = createAppStore(game);
    store.getState().startGame('earth-officer');
    store.getState().selectDestination({ destinationSystemId: 8 });
    store.getState().finishTravel(store.getState().travelToSelectedDestination()!);
    const paths = sceneAssetPaths(store.getState().world!, definition);
    const offers = game.definition.systems.find(system => system.id === 8)!.planet.offeredEntityDefinitionIds;
    expect(offers.filter(id => id !== null)).toEqual([2, 3, 47, 56, 57]);
    offers.forEach(id => {
      if (id !== null) expect(paths).toContain(image(id));
    });
  });
  it('covers station ship offers in every system that has them', () => {
    const store = createAppStore(game);
    store.getState().startGame('earth-officer');
    const world = store.getState().world!;
    const systems = game.definition.systems.filter(system => system.stations.some(s => s.shipOffers?.some(Boolean)));
    expect(systems.length).toBeGreaterThan(0);
    systems.forEach(system => {
      const paths = sceneAssetPaths(relocate(world, system.id), definition);
      system.stations
        .flatMap(station => station.shipOffers ?? [])
        .forEach(id => {
          if (id !== null && image(id)) expect(paths).toContain(image(id));
        });
    });
  });
});
