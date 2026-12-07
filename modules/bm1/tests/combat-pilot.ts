/** C10b acceptance-only survivability for long C2 paid-command campaigns.
 * Clone the player's hull under a new definition/geometry ID so NPC source
 * statistics, loadouts, damage, hostility, retaliation and draws remain real.
 * The pilot receives only extra hull; energy, shields, size, speed, weapon,
 * cooldowns, costs, station strengths and every original assertion are retained.
 * This fixture is not evidence of ordinary survival or combat balance. */
import pack from '../public/game/module.json';

export function withCombatPilot<T extends typeof pack>(input: T): T {
  const data = structuredClone(input);
  const ids = [...new Set(data.starts.map(start => start.player.entityDefinitionId))];
  ids.forEach(id => {
    const definition = data.content.entityDefinitions.find(entity => entity.id === id)!;
    const geometry = data.combatGeometry.entities.find(entity => entity.entityDefinitionId === id)!;
    data.content.entityDefinitions.push({ ...definition, id: id + 1000, maximumHull: 10000000 });
    data.combatGeometry.entities.push({ ...geometry, entityDefinitionId: id + 1000 });
  });
  data.starts.forEach(start => {
    start.player.entityDefinitionId += 1000;
    start.player.hull = 10000000;
  });
  return data;
}
