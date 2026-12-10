/** Validate a complete visit encounter before allocating/publishing any actors. */
import type { GameModule } from '../../content/game-module';
import { selectPopulation } from '../../features/production/production';
import { VisitEncounterResultSchema } from '../contracts/encounter-rules';
import { devFreeze } from '../dev-checks';
import { createEncounterActor } from '../model/encounter-actor';
import { commitWorld } from '../model/world-schema';
import { selectPlayerEntity, type NpcShipEntity, type WorldState } from '../model/world-state';
import { effectiveSystem } from './effective-stations';

/** Entry-only operation, never called by restore or by a tick. The host commits
 * once after all subsequent entry initializers succeed. Invalid module output
 * cannot consume the allocator, world stream or any live session state. */
export function initializeVisitEncounters(world: WorldState, game: GameModule): WorldState {
  const create = game.rules.createVisitEncounter;
  if (!create) return world;
  const player = selectPlayerEntity(world);
  const systemId = player.location.systemId;
  const system = game.definition.systems.find(candidate => candidate.id === systemId);
  const planet = world.entities.find(entity => entity.kind === 'planet');
  if (!system || !planet) throw new Error('Visit encounter requires an active system and planet.');
  // Slots captured before any encounter ship is appended (source numstations).
  const entrySlots = world.specialActorSlots.slice(0, world.entryActorSlotCount);
  const result = VisitEncounterResultSchema.parse(
    create(
      devFreeze({
        system: effectiveSystem(world, game, system),
        systems: devFreeze(game.definition.systems.map(row => effectiveSystem(world, game, row))),
        governments: game.definition.governments,
        randomState: world.randomState,
        population: selectPopulation(world, system),
        actorSlotCount: world.entryActorSlotCount,
        playerPosition: player.location.position,
        cameraZoom: world.cameraZoom,
      })
    )
  );
  const ships: NpcShipEntity[] = result.ships.map((spec, index) => {
    const vessel = game.catalog.getShipDefinition(spec.definitionId);
    if (!vessel) throw new Error('Encounter references an undeclared ship definition.');
    if (!game.definition.combatGeometry.entities.some(geometry => geometry.entityDefinitionId === vessel.id))
      throw new Error('Encounter ship requires authoritative entity geometry.');
    if (!game.definition.governments.some(government => government.id === spec.governmentId))
      throw new Error('Encounter references an undeclared government.');
    const initialTarget = spec.initialTarget;
    if (initialTarget.kind === 'actor-slot' && initialTarget.slot >= entrySlots.length)
      throw new Error('Encounter targets an actor slot outside the entry slots.');
    // An empty slot (slot 0 or a hole) leaves the ship without a target, as in the source.
    const targetEntityId = initialTarget.kind === 'planet' ? planet.id : (entrySlots[initialTarget.slot] ?? null);
    const sequence = world.nextEntitySequence + index;
    return createEncounterActor(
      sequence,
      systemId,
      vessel,
      spec.governmentId,
      { name: spec.name, raceId: spec.raceId ?? null },
      { position: spec.position, rotationDegrees: spec.rotationDegrees ?? 0 },
      targetEntityId
    );
  });
  return commitWorld({
    ...world,
    randomState: result.randomState,
    nextEntitySequence: world.nextEntitySequence + ships.length,
    specialActorSlots: [...world.specialActorSlots, ...ships.map(ship => ship.id)],
    entities: [...world.entities, ...ships],
  });
}
