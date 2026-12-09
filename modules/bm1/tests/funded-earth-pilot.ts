/** Fund the acceptance pilot and increase only player hull. The fixture consumes
 * the ordinary visit traffic draws but omits those actors. Disabling autonomous
 * fire and departure keeps station and defender changes attributable to paid
 * player commands. The adjusted start still passes production content validation. */
import { createGameModule } from '@engine/content/game-module';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { withCombatPilot } from './combat-pilot';
import { isolatePlayerCombat } from './isolated-player-combat';
import { withoutVisitTraffic } from './isolated-traffic';
import { withSeededRunabout } from './seeded-runabout';

export { advancePilot, destroyThroughCommands } from './station-combat-pilot';

export function createFundedEarthGame(encounterSeed?: number) {
  const definition = withCombatPilot(withSeededRunabout(pack));
  const start = definition.starts.find(candidate => candidate.id === 'earth-officer')!;
  start.player.resources.antimatter = 100000;
  // Optional authored seed variants are solely for proving each live roster
  // outcome. Their evidence must record this deviation from the canonical165.
  if (encounterSeed !== undefined) start.npcSpawn!.seed = encounterSeed;
  return createGameModule(definition, withoutVisitTraffic(isolatePlayerCombat(rules)));
}
