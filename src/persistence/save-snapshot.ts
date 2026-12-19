/** Versioned, host-neutral save boundary for one completed simulation world. */
import { z } from 'zod';
import type { GameModule } from '../content/game-module';
import { validateAsteroidsState } from '../features/asteroids/asteroids';
import { totalCargoTons } from '../features/cargo/cargo-quantities';
import { validateGovernmentsState } from '../features/governments/governments';
import { validateSavedMissions } from '../features/missions/visit-missions';
import { validatePowerAllocation } from '../features/power/power';
import { validateSavedCommerce } from '../features/trade/commerce';
import { validateLocalRouteState } from '../features/travel/local-routes';
import { ProjectileFlightDefinitionSchema } from '../simulation/contracts/projectile-rules';
import { devFreeze } from '../simulation/dev-checks';
import { isEarlierRuntimeEntityId } from '../simulation/model/entity-components';
import { canPublishNotice } from '../simulation/model/player-feedback';
import { validateProgressionState } from '../simulation/model/progression-state';
import {
  parseWorldState,
  selectPlayerEntity,
  WorldStateSchema,
  type WorldState,
} from '../simulation/model/world-state';
import { validateSavedConstruction } from './construction-validation';
import { validateSavedEncounters } from './encounter-validation';
import { supportsSavedLaunch, validateSavedEquipment } from './equipment-validation';
import { validateSavedFleet } from './fleet-validation';
import { validateSavedLifecycle } from './lifecycle-validation';
import { validateSavedSpecialEffects } from './special-effect-validation';

export const SAVE_SCHEMA_VERSION = 29 as const;

export const SaveSnapshotSchema = z
  .object({
    saveSchemaVersion: z.literal(SAVE_SCHEMA_VERSION),
    module: z
      .object({
        id: z.string().regex(/^[a-z][a-z0-9-]*$/),
        version: z.string().min(1),
      })
      .strict()
      .readonly(),
    startId: z.string().regex(/^[a-z][a-z0-9-]*$/),
    /** Includes cooldown, repair state, tick, allocator and seeded RNG state. */
    world: WorldStateSchema,
  })
  .strict()
  .readonly();

export type SaveSnapshot = z.infer<typeof SaveSnapshotSchema>;

/** Capture a stable world as data, with no store, renderer or browser objects. */
export function createSaveSnapshot(world: WorldState, startId: string, gameModule: GameModule): SaveSnapshot {
  return parseSaveSnapshot(
    {
      saveSchemaVersion: SAVE_SCHEMA_VERSION,
      module: {
        id: gameModule.definition.id,
        version: gameModule.definition.version,
      },
      startId,
      world: { ...world, actorDeathEvents: [] },
    },
    gameModule
  );
}

/** Validate a proposed publication against the complete save/content contract.
 * Transaction callers need the assertion, rather than a retained snapshot. */
export function assertSaveable(world: WorldState, startId: string, gameModule: GameModule): void {
  createSaveSnapshot(world, startId, gameModule);
}

/**
 * Parse untrusted JSON and check module-owned references before publication.
 * Authors must bump the module version whenever content or rules affect existing worlds.
 */
export function parseSaveSnapshot(input: unknown, gameModule: GameModule): SaveSnapshot {
  const parsed = SaveSnapshotSchema.parse(input);
  const { definition, catalog, rules } = gameModule;
  if (parsed.module.id !== definition.id || parsed.module.version !== definition.version) {
    throw new Error('Save belongs to an incompatible game module or version.');
  }
  const start = definition.starts.find(start => start.id === parsed.startId);
  if (!start) {
    throw new Error('Save references an unavailable starting choice.');
  }
  // Deaths are presentation-only. Validate their shape at the JSON boundary,
  // then discard even a supplied event: restoring must never animate old deaths.
  const world = parseWorldState({ ...parsed.world, actorDeathEvents: [] });
  validateLocalRouteState(world, gameModule);
  validateAsteroidsState(world, gameModule);
  if (Object.hasOwn(world, 'powerAllocation') !== Boolean(rules.power))
    throw Error('Saved power allocation differs from the selected capability.');
  if (rules.power) validatePowerAllocation(world.powerAllocation, rules.power);
  if (
    world.entities.some(
      entity =>
        entity.kind !== 'planet' &&
        !definition.combatGeometry.entities.some(geometry => geometry.entityDefinitionId === entity.definitionId)
    )
  )
    throw new Error('Save references unavailable authoritative entity geometry.');
  world.entities.forEach(actor => {
    const combat = actor.kind === 'npc-ship' ? actor.combat : actor.kind === 'station' ? actor.combat?.state : null;
    if (combat?.fallbackPrimaryWeaponId != null && !catalog.getWeaponDefinition(combat.fallbackPrimaryWeaponId))
      throw Error('Saved fallback weapon is unavailable.');
  });
  if (Object.hasOwn(world, 'governments') !== Boolean(rules.governments) || (rules.governments && !world.governments))
    throw Error('Saved government state differs from the selected capability.');
  if (world.governments) validateGovernmentsState(world.governments, gameModule);
  if (
    Object.hasOwn(world, 'governmentVictory') &&
    (!world.governmentVictory ||
      !rules.governments?.victory ||
      !definition.governments.some(row => row.id === world.governmentVictory!.governmentId))
  )
    throw Error('Saved government victory requires a victory policy and declared government.');
  validateSavedFleet(world, gameModule);
  validateProgressionState(world.progression, gameModule.definition.progression);
  validateSavedEquipment(world, gameModule);
  validateSavedSpecialEffects(world, gameModule);
  const expectedStationIds = validateSavedLifecycle(world, parsed.startId, gameModule);
  const player = selectPlayerEntity(world);
  if ((player.identity?.raceId ?? null) !== (start.player.identity?.raceId ?? null))
    throw Error('Saved player race differs from the authored starting choice.');
  if (!canPublishNotice(player.feedback.notice)) throw Error('Saved player notice sequence is exhausted.');
  if (Object.hasOwn(world, 'production') !== Boolean(rules.production) || (rules.production && !world.production))
    throw Error('Saved production state differs from the selected capability.');
  if (world.production) {
    const enteredIds = new Set(world.production.population.map(entry => entry.systemId));
    if (
      !enteredIds.has(player.location.systemId) ||
      world.production.population.some(entry => !definition.systems.some(system => system.id === entry.systemId)) ||
      world.construction?.stations.some(station => !enteredIds.has(station.systemId))
    )
      throw Error('Saved production population scopes do not match the entered systems.');
  }
  const system = definition.systems.find(candidate => candidate.id === player.location.systemId);
  const vessel = catalog.getShipDefinition(player.definitionId);
  world.projectiles.forEach(projectile => {
    if (projectile.targetEntityId !== null && !isEarlierRuntimeEntityId(projectile.targetEntityId, projectile.id))
      throw Error('Saved projectile target did not exist before emission.');
    const emitter = world.entities.find(actor => actor.id === projectile.emitterEntityId);
    if (
      emitter &&
      (emitter.kind === 'planet' ||
        (emitter.kind !== 'player-ship' && emitter.definitionId !== projectile.emitterDefinitionId))
    )
      throw Error('Saved projectile emitter disagrees with its captured definition.');
    const flight = rules.getProjectileFlight?.(projectile.weaponDefinitionId);
    if (
      !flight ||
      !rules.advanceProjectileMotion ||
      (projectile.emitterEntityId === world.playerEntityId
        ? !supportsSavedLaunch(gameModule, projectile.emitterDefinitionId, projectile.weaponDefinitionId)
        : !catalog.getEntityDefinition(projectile.emitterDefinitionId)) ||
      !catalog.getWeaponDefinition(projectile.weaponDefinitionId) ||
      !definition.combatGeometry.projectiles.some(visual => visual.weaponDefinitionId === projectile.weaponDefinitionId)
    )
      throw Error('Save references an unavailable projectile capability.');
    const spec = ProjectileFlightDefinitionSchema.parse(flight);
    if (
      (projectile.impactAgeTicks === null && projectile.ageTicks >= spec.maximumAgeTicks) ||
      (projectile.impactAgeTicks !== null &&
        (projectile.impactAgeTicks >= spec.impactDurationTicks ||
          projectile.ageTicks - projectile.impactAgeTicks >= spec.maximumAgeTicks))
    )
      throw Error('Saved projectile has already expired.');
  });
  if (!system || !vessel) throw new Error('Save references an unavailable player vessel or system.');
  if (player.condition.hull > vessel.maximumHull || player.condition.shields > vessel.maximumShields) {
    throw new Error('Saved player durability exceeds vessel limits.');
  }
  const cargoTons = totalCargoTons(player.inventory.cargo);
  if (!Number.isSafeInteger(cargoTons) || cargoTons > vessel.cargoCapacity) {
    throw new Error('Saved cargo exceeds vessel capacity or supported quantity limits.');
  }
  if (world.date.minor > definition.calendar.daysPerMajor) {
    throw new Error('Saved date exceeds the selected module calendar.');
  }
  if (!Number.isSafeInteger(world.tick) || !Number.isSafeInteger(world.nextEntitySequence)) {
    throw new Error('Saved tick or runtime allocator is outside the safe integer range.');
  }
  if (!definition.gameplayZoomLevels.includes(world.cameraZoom)) {
    throw new Error('Saved camera zoom is not available in the selected module.');
  }
  const resourceKeys = Object.keys(player.inventory.resources);
  if (
    resourceKeys.length !== definition.resources.length ||
    !definition.resources.every(resource => resourceKeys.includes(resource.id))
  ) {
    throw new Error('Saved player resources do not match the selected module.');
  }
  if (world.npcBeamEvents.some(event => !catalog.getWeaponDefinition(event.weaponDefinitionId)))
    throw new Error('Saved NPC beam references an unavailable weapon.');
  const weaponId = player.armament.weaponDefinitionId;
  if (weaponId !== null && !catalog.getWeaponDefinition(weaponId)) {
    throw new Error('Save references an unavailable player weapon.');
  }
  if (
    world.selectedDestinationSystemId !== null &&
    !definition.systems.some(candidate => candidate.id === world.selectedDestinationSystemId)
  ) {
    throw new Error('Save references an unavailable destination system.');
  }
  // This slice has exactly one indestructible planet and its authored stations.
  // Validate their identities; ordinary world parsing checks runtime ID links.
  const planets = world.entities.filter(entity => entity.kind === 'planet');
  validateSavedConstruction(world, gameModule);
  const constructedIds = new Set(world.construction?.stations.map(station => station.id) ?? []);
  const stations = world.entities
    .filter(entity => entity.kind === 'station')
    .filter(entity => !constructedIds.has(entity.stationId));
  const expectedStations = system.stations.filter(station => expectedStationIds.includes(station.id));
  if (planets.length !== 1 || stations.length !== expectedStations.length) {
    throw new Error('Saved system composition differs from selected module content.');
  }
  const planet = planets[0]!;
  if (
    planet.location.rotationDegrees !== 0 ||
    planet.location.position.x !== system.planet.placement.position.x ||
    planet.location.position.y !== system.planet.placement.position.y
  ) {
    throw new Error('Saved planet placement differs from selected module content.');
  }
  if (
    stations.some(
      station =>
        !expectedStations.some(
          authored =>
            authored.id === station.stationId &&
            authored.structureDefinitionId === station.definitionId &&
            station.location.rotationDegrees === authored.rotationDegrees &&
            station.location.position.x === planet.location.position.x + authored.positionOffset.x &&
            station.location.position.y === planet.location.position.y + authored.positionOffset.y
        )
    )
  ) {
    throw new Error('Save references an unavailable station.');
  }
  const npcs = world.entities.filter(entity => entity.kind === 'npc-ship');
  if (
    npcs.some(npc => {
      const ship = catalog.getShipDefinition(npc.definitionId);
      if (!definition.governments.some(government => government.id === npc.governmentId)) return true;
      if (npc.location.systemId !== system.id || !ship) return true;
      if (npc.condition.hull > ship.maximumHull || npc.condition.shields > ship.maximumShields) return true;
      if (!npc.tradeOffer) return false;
      const currencyId = npc.tradeOffer.currencyId;
      return !definition.resources.some(resource => resource.id === currencyId);
    })
  ) {
    throw new Error('Save references an invalid NPC or merchant balance.');
  }
  validateSavedEncounters(world, start, Boolean(gameModule.rules.createVisitEncounter || gameModule.rules.fleet));
  validateSavedCommerce(world, gameModule, parsed.startId);
  validateSavedMissions(world, gameModule);
  return devFreeze({
    saveSchemaVersion: SAVE_SCHEMA_VERSION,
    module: devFreeze({ ...parsed.module }),
    startId: parsed.startId,
    world,
  });
}
