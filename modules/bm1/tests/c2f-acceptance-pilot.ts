/** Acceptance-only authored funding and C10b player-only extra hull. NPC source
 * statistics, encounter seed, positions and energy remain unchanged. The clone
 * C10c consumes entry traffic draws but omits independent visit traffic so C2
 * station/defender counts remain attributable to those paid commands. C10d also
 * isolates automatic combat/departure: projectile allocation and peaceful exits
 * must not masquerade as player-owned replacements or deleted defenders. The clone
 * crosses production content validation; it proves neither ordinary progression
 * nor combat survival. See combat-pilot.ts for the isolated hull adaptation. */
import { createGameModule } from '@engine/content/game-module';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { withCombatPilot } from './combat-pilot';
import { isolatePlayerCombat } from './isolated-player-combat';
import { withoutVisitTraffic } from './isolated-traffic';
import { withSeededRunabout } from './seeded-runabout';

export { advancePilot, destroyThroughCommands } from './c2d-acceptance-pilot';

export function createFundedEarthGame(encounterSeed?: number) {
  // Retain the existing C10b hull fixture and exact paid-command assertions.
  const definition = withCombatPilot(withSeededRunabout(pack));
  const start = definition.starts.find(candidate => candidate.id === 'earth-officer')!;
  start.player.resources.antimatter = 100000;
  // Optional authored seed variants are solely for proving each live roster
  // outcome. Their evidence must record this deviation from the canonical165.
  if (encounterSeed !== undefined) start.npcSpawn!.seed = encounterSeed;
  return createGameModule(definition, withoutVisitTraffic(isolatePlayerCombat(rules)));
}
