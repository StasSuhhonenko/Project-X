/** C10a: every system entry now adds the source's ordinary encounter population
 * (traders, allied and enemy ships, pirates). Tests about authored starts,
 * lifecycle defenders or station behaviour select the actors they mean with
 * these helpers; the encounter population itself is covered by
 * `encounter-rules.test.ts`. Filtering here never hides an authored or
 * lifecycle actor: only ships carrying visit-encounter identity are excluded. */
import type { WorldState } from '@engine/simulation/model/world-state';

type Entity = WorldState['entities'][number];

export function isEncounterShip(entity: Entity): boolean {
  return entity.kind === 'npc-ship' && entity.encounter !== null;
}

/** Every entity except visit-encounter ships, in world order. */
export function withoutEncounterShips(world: WorldState): readonly Entity[] {
  return world.entities.filter(entity => !isEncounterShip(entity));
}

/** Authored and lifecycle-generated NPC ships, in world order. */
export function nonEncounterNpcs(world: WorldState) {
  return world.entities.filter(
    (entity): entity is Extract<Entity, { kind: 'npc-ship' }> => entity.kind === 'npc-ship' && entity.encounter === null
  );
}
