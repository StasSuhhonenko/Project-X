/** Sole start/arrival entry composition. Spatial stations (and existing
 * defenders) must already be constructed. Restore deliberately bypasses this. */
import type { GameModule } from '../../content/game-module';
import { enterGovernmentSystem } from '../../features/governments/governments-entry';
import { initializeVisitMissions } from '../../features/missions/visit-missions';
import { enterProductionSystem } from '../../features/production/production';
import { initializeCommerce } from '../../features/trade/commerce';
import { freezeWorld } from '../model/world-schema';
import type { WorldState } from '../model/world-state';
import { initializeConstruction, initializeConstructionPresence } from './construction';
import { enterEquipmentMarket } from './equipment';
import { initializeFleetPresence } from './fleet';
import { initializeVisitEncounters } from './visit-encounters';

/** Pure detached composition; callers publish only after every stage succeeds. */
export function initializeSystemVisit(world: WorldState, game: GameModule, startId: string | null): WorldState {
  // Population must be established before classification observes population and strength.
  world = enterProductionSystem(world, game);
  world = enterGovernmentSystem(world, game);
  world = initializeConstructionPresence(initializeConstruction(world, game.rules), game);
  const entered = freezeWorld({ ...world, entryActorSlotCount: world.specialActorSlots.length });
  const encountered = initializeVisitEncounters(entered, game);
  const equipped = enterEquipmentMarket(initializeFleetPresence(encountered, game), game);
  const traded = initializeCommerce(equipped, game, startId);
  return initializeVisitMissions(traded, game);
}
