import type { GameModule } from '../../content/game-module';
import type { SystemDefinition } from '../../content/schemas/game-module';
import { isUInt32 } from '../../random/seeded-random';
import type { GameRules } from '../../simulation/contracts/game-rules';
import { devFreeze } from '../../simulation/dev-checks';
import type { Position } from '../../simulation/model/entity-components';
import { applyCommandStandingDelta, selectSystemStrength } from '../../simulation/model/lifecycle-state';
import { publishPlayerNotice } from '../../simulation/model/player-feedback';
import { creditResource } from '../../simulation/model/resource-balances';
import { commitWorld } from '../../simulation/model/world-schema';
import { selectPlayerEntity, type WorldState } from '../../simulation/model/world-state';
import { totalCargoTons } from '../cargo/cargo-quantities';
import { selectSystemGovernments } from '../governments/governments';
import { selectPopulation } from '../production/production';
import { AsteroidReleaseDecisionSchema, type AsteroidRules } from './asteroid-rules';
import { AsteroidsStateSchema, type AsteroidsState, type AsteroidState } from './asteroids-state';

/** Saved source pixels must retain integer-pixel precision; huge finite coordinates cannot. */
function validStagePosition(position: Position): boolean {
  return (
    Number.isFinite(position.x) &&
    Number.isFinite(position.y) &&
    Math.abs(position.x) <= Number.MAX_SAFE_INTEGER &&
    Math.abs(position.y) <= Number.MAX_SAFE_INTEGER
  );
}

function sameCoordinate(actual: number, expected: number): boolean {
  // Forward and inverse camera arithmetic can differ by a few floating-point rounding steps.
  return (
    Number.isFinite(expected) &&
    Math.abs(actual - expected) <= Number.EPSILON * Math.max(1, Math.abs(actual), Math.abs(expected)) * 8
  );
}

function lifetimeTicks(asteroid: AsteroidState, rules: AsteroidRules): number {
  return asteroid.ageTicks + (asteroid.phase === 'harvesting' ? asteroid.harvestFrame! - rules.harvestStartFrame : 0);
}

export function createAsteroidsState(world: WorldState): AsteroidsState {
  const player = selectPlayerEntity(world);
  const planet = world.entities.find(entity => entity.kind === 'planet');
  if (!planet) throw Error('Asteroid visit requires a planet.');
  return devFreeze({
    visitId: `${player.location.systemId}:${planet.id}:${world.tick}`,
    enteredTick: world.tick,
    nextSerial: 0,
    objects: [],
  });
}

export function validateAsteroidRules(rules: AsteroidRules): void {
  if (
    !Number.isSafeInteger(rules.harvestDurationTicks) ||
    rules.harvestDurationTicks <= 0 ||
    !Number.isSafeInteger(rules.harvestStartFrame) ||
    rules.harvestStartFrame <= 0 ||
    !Number.isSafeInteger(rules.harvestStartFrame + rules.harvestDurationTicks)
  )
    throw Error('Asteroid harvest timing must use positive safe integer frames.');
  if (
    ['canSpawn', 'acceptsAsteroid', 'spawn', 'outsideBounds', 'resolveRelease', 'worldToStage', 'stageToWorld'].some(
      key => typeof rules[key as keyof AsteroidRules] !== 'function'
    )
  )
    throw Error('Asteroid capability requires complete policies.');
}

export function validateAsteroidsState(world: WorldState, game: Pick<GameModule, 'rules' | 'definition'>): void {
  const rules = game.rules.asteroids;
  if (Object.hasOwn(world, 'asteroids') !== Boolean(rules))
    throw Error('Saved asteroid state differs from the selected capability.');
  if (!rules) return;
  validateAsteroidRules(rules);
  const state = AsteroidsStateSchema.parse(world.asteroids);
  const planet = world.entities.find(entity => entity.kind === 'planet');
  const player = selectPlayerEntity(world);
  const system = game.definition.systems.find(row => row.id === player.location.systemId);
  const elapsedTicks = world.tick - state.enteredTick;
  const camera = { playerPosition: player.location.position, cameraZoom: world.cameraZoom };
  if (
    !system ||
    elapsedTicks < 0 ||
    state.nextSerial > elapsedTicks ||
    (!rules.canSpawn(system) && (state.nextSerial > 0 || state.objects.length > 0)) ||
    state.visitId !== `${player.location.systemId}:${planet?.id}:${state.enteredTick}` ||
    new Set(state.objects.map(object => object.id)).size !== state.objects.length ||
    (world.status !== 'active' && state.objects.length > 0) ||
    state.objects.some((object, index) => {
      const serial = Number(object.id.slice(state.visitId.length + 1));
      if (
        rules.acceptsAsteroid(object) !== true ||
        object.id !== `${state.visitId}:${serial}` ||
        !Number.isSafeInteger(serial) ||
        serial < 0 ||
        serial >= state.nextSerial ||
        object.ageTicks < 1
      )
        return true;
      const lifetime = lifetimeTicks(object, rules);
      // Serial gaps include culled actors. Each allocation requires its own tick,
      // both before this actor was born and after it when newer actors were created.
      if (serial + lifetime > elapsedTicks || lifetime < state.nextSerial - serial) return true;
      const previous = state.objects[index - 1];
      if (previous) {
        const serialGap = serial - Number(previous.id.slice(state.visitId.length + 1));
        if (serialGap <= 0 || lifetimeTicks(previous, rules) - lifetime < serialGap) return true;
      }
      if (object.phase !== 'harvesting') return object.stagePosition !== null || object.harvestFrame !== null;
      if (!object.stagePosition || object.harvestFrame === null || !validStagePosition(object.stagePosition))
        return true;
      const harvestedTicks = object.harvestFrame - rules.harvestStartFrame;
      if (
        harvestedTicks < 0 ||
        harvestedTicks >= rules.harvestDurationTicks ||
        serial + object.ageTicks + harvestedTicks > elapsedTicks
      )
        return true;
      const expected = rules.stageToWorld({ ...camera, stagePosition: object.stagePosition });
      return !sameCoordinate(object.position.x, expected.x) || !sameCoordinate(object.position.y, expected.y);
    })
  )
    throw Error('Invalid asteroid state for the current visit.');
}

/** Called after movement and immediate hit settlement. No capability means no policy calls or draws. */
export function advanceAsteroids(
  world: WorldState,
  rules: GameRules,
  systems: readonly SystemDefinition[]
): WorldState {
  const policy = rules.asteroids;
  if (!policy || !world.asteroids || world.status !== 'active') return world;
  const state = world.asteroids;
  const player = selectPlayerEntity(world);
  const system = systems.find(row => row.id === player.location.systemId);
  if (!system) throw Error('Asteroid tick requires the current system.');
  if (state.objects.length === 0 && !policy.canSpawn(system)) return world;
  const camera = { playerPosition: player.location.position, cameraZoom: world.cameraZoom };
  const result = policy.spawn(
    devFreeze({ ...camera, system, speedPerFrame: player.motion.speedPerFrame, randomState: world.randomState })
  );
  if (!result || typeof result !== 'object') throw Error('Invalid asteroid spawn result.');
  if (result.asteroid !== null || result.randomState !== world.randomState) {
    if (!isUInt32(result.randomState) || Object.keys(result).length !== 2)
      throw Error('Invalid asteroid spawn random state or result shape.');
    const asteroid = result.asteroid;
    if (
      asteroid !== null &&
      (typeof asteroid !== 'object' ||
        Array.isArray(asteroid) ||
        Object.keys(asteroid).length !== 4 ||
        !asteroid.position ||
        typeof asteroid.position !== 'object' ||
        Array.isArray(asteroid.position) ||
        Object.keys(asteroid.position).length !== 2 ||
        !Number.isFinite(asteroid.position.x) ||
        !Number.isFinite(asteroid.position.y) ||
        !Number.isFinite(asteroid.scalePercent) ||
        asteroid.scalePercent <= 0 ||
        !Number.isSafeInteger(asteroid.artType) ||
        asteroid.artType <= 0 ||
        !Number.isFinite(asteroid.spinDegreesPerTick) ||
        policy.acceptsAsteroid(asteroid) !== true)
    )
      throw Error('Invalid asteroid spawn attributes.');
  }
  // Empty fields outside eligible systems retain identity and avoid another world validation each tick.
  if (!result.asteroid && state.objects.length === 0 && result.randomState === world.randomState) return world;
  const spawned: AsteroidState[] = result.asteroid
    ? [
        {
          ...result.asteroid,
          id: `${state.visitId}:${state.nextSerial}`,
          ageTicks: 0,
          phase: 'drifting',
          harvestFrame: null,
          stagePosition: null,
        },
      ]
    : [];
  const nextSerial = state.nextSerial + spawned.length;
  if (!Number.isSafeInteger(nextSerial)) throw Error('Asteroid serial exhausted.');
  const objects = [...state.objects, ...spawned].flatMap((object): AsteroidState[] => {
    if (object.phase === 'harvesting') {
      const harvestFrame = object.harvestFrame! + 1;
      if (harvestFrame >= policy.harvestStartFrame + policy.harvestDurationTicks) return [];
      // The module's source-stage position stays fixed through camera movement and zoom changes.
      return [
        {
          ...object,
          harvestFrame,
          position: policy.stageToWorld({ ...camera, stagePosition: object.stagePosition! }),
        },
      ];
    }
    const ageTicks = object.ageTicks + 1;
    if (!Number.isSafeInteger(ageTicks)) throw Error('Asteroid age exhausted.');
    if (ageTicks % 2 === 1 && policy.outsideBounds(devFreeze({ ...camera, position: object.position }))) return [];
    return [{ ...object, ageTicks }];
  });
  return commitWorld({ ...world, randomState: result.randomState, asteroids: { ...state, objects, nextSerial } });
}

/** Validate a live release, then publish the complete outcome once. Inert and stale IDs retain identity. */
export function releaseAsteroid(world: WorldState, game: GameModule, asteroidId: string): WorldState {
  const policy = game.rules.asteroids;
  if (typeof asteroidId !== 'string' || world.status !== 'active' || !policy || !world.asteroids) return world;
  const asteroid = world.asteroids.objects.find(row => row.id === asteroidId);
  if (!asteroid || asteroid.phase !== 'drifting') return world;
  const player = selectPlayerEntity(world);
  const system = game.definition.systems.find(row => row.id === player.location.systemId);
  const vessel = game.catalog.getShipDefinition(player.definitionId);
  if (!system || !vessel) return world;
  const freeCargoTons = vessel.cargoCapacity - totalCargoTons(player.inventory.cargo);
  const result = AsteroidReleaseDecisionSchema.parse(
    policy.resolveRelease(
      devFreeze({
        scalePercent: asteroid.scalePercent,
        freeCargoTons,
        governmentId: selectSystemGovernments(world, system).governmentId,
        strength: selectSystemStrength(world, system),
        populationBillions: selectPopulation(world, system),
        technologyWeaponIds: player.equipment?.technologyWeaponIds ?? [],
      })
    )
  );
  if (result.kind === 'refuse') return publishPlayerNotice(world, result.notice);
  let candidate = world;
  if (result.kind === 'harvest') {
    if (result.gain > freeCargoTons) throw Error('Asteroid gain exceeds free cargo space.');
    const resources = creditResource(player.inventory.resources, result.resourceId, result.gain);
    candidate = {
      ...world,
      entities: world.entities.map(entity =>
        entity === player ? { ...player, inventory: { ...player.inventory, resources } } : entity
      ),
      lifecycle: {
        ...world.lifecycle,
        systemStanding: applyCommandStandingDelta(world.lifecycle.systemStanding, system.id, result.standingDelta),
      },
    };
  }
  const objects = world.asteroids.objects.map((object): AsteroidState => {
    if (object !== asteroid) return object;
    if (result.kind === 'latch') return { ...object, phase: 'latched' };
    return {
      ...object,
      phase: 'harvesting',
      harvestFrame: policy.harvestStartFrame,
      stagePosition: policy.worldToStage({
        position: object.position,
        playerPosition: player.location.position,
        cameraZoom: world.cameraZoom,
      }),
    };
  });
  return publishPlayerNotice({ ...candidate, asteroids: { ...world.asteroids, objects } }, result.notice);
}
