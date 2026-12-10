import type { GameModule } from '../../content/game-module';
import { selectPopulation } from '../../features/production/production';
import { devFreeze } from '../dev-checks';
import { selectPlayerEntity, type WorldState } from '../model/world-state';

/** Both surface branches share one geometry decision per Transport command. */
export function canReachSurface(world: WorldState, game: GameModule): boolean {
  const player = selectPlayerEntity(world);
  if (world.status !== 'active' || player.condition.repairing || !game.rules.transport) return false;
  const system = game.definition.systems.find(row => row.id === player.location.systemId);
  const planet = world.entities.find(row => row.kind === 'planet');
  if (!system || !planet) return false;
  return (
    game.rules.transport.canReachSurface(
      devFreeze({
        system,
        population: selectPopulation(world, system),
        playerPosition: player.location.position,
        playerDefinitionId: player.definitionId,
        playerHeadingDegrees: player.location.rotationDegrees,
        planetPosition: planet.location.position,
        cameraZoom: world.cameraZoom,
      })
    ) === true
  );
}
