/** Surface work, the reserved wormhole step, colonisation and boarding share one transaction. */
import type { GameModule } from '../../content/game-module';
import { coloniseSystem } from '../../features/governments/colonisation';
import { transportToSurface } from '../../features/missions/missions';
import { selectPopulation } from '../../features/production/production';
import { selectLocalRouteObjects } from '../../features/travel/local-routes';
import { publishPlayerNotice } from '../model/player-feedback';
import { selectPlayerEntity, type WorldState } from '../model/world-state';
import { boardSelectedShip } from './boarding';
import { canReachSurface } from './surface-reach';

/** Store callers publish only the final return value; later notices replace earlier ones. */
export function transport(world: WorldState, game: GameModule): WorldState {
  const reachable = canReachSurface(world, game);
  const surface = transportToSurface(world, game, reachable);
  const player = selectPlayerEntity(world);
  const delivered =
    surface !== world && selectPlayerEntity(surface).inventory.cargo.length < player.inventory.cargo.length;
  const system = game.definition.systems.find(row => row.id === player.location.systemId);
  const disposition = !delivered ? 'none' : system && selectPopulation(world, system) < 0 ? 'orbital' : 'surface';
  const interact = game.rules.transport?.interactWithLocalObject;
  const local =
    interact && world.status === 'active'
      ? (selectLocalRouteObjects(surface, game.rules) ?? []).reduce((candidate, facts) => {
          const notice = interact(facts);
          return notice ? publishPlayerNotice(candidate, notice) : candidate;
        }, surface)
      : surface;
  const colony = coloniseSystem(local, game, reachable, disposition);
  if (colony.refusal !== null) return publishPlayerNotice(world, { code: 'surface-mission', message: colony.refusal });
  return boardSelectedShip(colony.world, game);
}
