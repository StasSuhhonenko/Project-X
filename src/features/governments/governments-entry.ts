import type { GameModule } from '../../content/game-module';
import { devFreeze } from '../../simulation/dev-checks';
import { selectSystemStrength } from '../../simulation/model/lifecycle-state';
import { selectPlayerEntity, type WorldState } from '../../simulation/model/world-state';
import { selectPopulation } from '../production/production';
import { assignSystemGovernments, selectSystemGovernments } from './governments';

/** Restore and map reads deliberately bypass entry classification. */
export function enterGovernmentSystem(world: WorldState, game: GameModule): WorldState {
  const policy = game.rules.governments;
  if (!policy) return world;
  const systemId = selectPlayerEntity(world).location.systemId;
  const system = game.definition.systems.find(row => row.id === systemId);
  if (!system) throw Error('Government entry requires a declared system.');
  const classificationId = policy.classifyEntry(
    devFreeze({
      systemId,
      ...selectSystemGovernments(world, system),
      standing: world.lifecycle.systemStanding.find(row => row.systemId === systemId)?.value ?? null,
      populationBillions: selectPopulation(world, system),
      strength: selectSystemStrength(world, system),
    })
  );
  return assignSystemGovernments(world, game, [{ systemId, classificationId }]);
}
