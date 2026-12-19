/** Sole start/arrival entry composition. Spatial stations (and existing
 * defenders) must already be constructed. Restore deliberately bypasses this. */
import { createPowerAllocation } from '../../features/power/power';
import type { GameModule } from '../../content/game-module';
import { createAsteroidsState } from '../../features/asteroids/asteroids';
import { enterGovernmentSystem } from '../../features/governments/governments-entry';
import { initializeVisitMissions } from '../../features/missions/visit-missions';
import { initializePopulation } from '../../features/production/production';
import { initializeCommerce } from '../../features/trade/commerce';
import { createLocalRouteState } from '../../features/travel/local-routes';
import { freezeWorld } from '../model/world-schema';
import { selectPlayerEntity, type WorldState } from '../model/world-state';
import { initializeConstruction, initializeConstructionPresence } from './construction';
import { enterEquipmentMarket } from './equipment';
import { initializeFleetPresence } from './fleet';
import { initializeVisitEncounters } from './visit-encounters';

/** Pure detached composition; callers publish only after every stage succeeds. */
export function initializeSystemVisit(world: WorldState, game: GameModule, startId: string | null): WorldState {
  if (game.rules.asteroids && !world.asteroids) world = { ...world, asteroids: createAsteroidsState(world) };
  if (game.rules.power && !world.powerAllocation)
    world = { ...world, powerAllocation: createPowerAllocation(game.rules.power) };
  if (game.rules.localRoutes && !world.localRoutes)
    world = {
      ...world,
      localRoutes: createLocalRouteState(
        world,
        selectPlayerEntity(world).location.systemId,
        game.rules,
        game.definition.systems
      )!,
    };
  // Population must be established before classification observes population and strength.
  world = initializePopulation(world, game, selectPlayerEntity(world).location.systemId);
  world = enterGovernmentSystem(world, game);
  world = initializeConstructionPresence(initializeConstruction(world, game.rules), game);
  const entered = freezeWorld({ ...world, entryActorSlotCount: world.specialActorSlots.length });
  const encountered = initializeVisitEncounters(entered, game);
  const equipped = enterEquipmentMarket(initializeFleetPresence(encountered, game), game);
  const traded = initializeCommerce(equipped, game, startId);
  return initializeVisitMissions(traded, game);
}
