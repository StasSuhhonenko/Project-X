/** Production builds neither freeze state nor parse whole worlds. These tests
 * load every module with development checks off and confirm that focused
 * invariants and world ownership still hold without them. */
import { describe, expect, it, vi } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { isDevelopmentChecks } from '../../src/simulation/dev-checks';
import { createStartingWorld } from '../../src/simulation/model/world-construction';
import { applyProgressionAssignment, applyProgressionDelta } from '../../src/simulation/model/progression-state';
import {
  commitWorldTick,
  parseWorldState,
  selectPlayerEntity,
  selectPlayerMovementState,
  type PrimaryWeaponState,
} from '../../src/simulation/model/world-state';
import { selectEquipmentView } from '../../src/ui/equipment-view';

// The development flag is read when its module loads, so switch it off before
// any import runs.
vi.hoisted(() => vi.stubEnv('DEV', false));

const game = createGameModule(demo, rules);
function demoWorld(startId = 'surveyor') {
  const store = createAppStore(game);
  store.getState().startGame(startId);
  return { store, world: store.getState().world! };
}

const channel: PrimaryWeaponState = {
  weaponDefinitionId: 8,
  cooldownRemainingFrames: 3,
  shotSequence: 0,
  resolvedShotSequence: 0,
  lastAcceptedShot: null,
};
/** A bare engine world whose player carries two additional firing channels. */
function equippedWorld() {
  const base = createStartingWorld({
    initialDate: { major: 1, minor: 1 },
    player: {
      entityDefinitionId: 9,
      systemId: 3,
      position: { x: 0, y: 0 },
      rotationDegrees: 0,
      speedPerFrame: 0,
      flightMode: 'impulse',
      hull: 20,
      shields: 10,
      energy: 8,
      notice: null,
      resources: {},
      repairing: false,
    },
    initialPrimaryWeapon: { weaponDefinitionId: 7, initialCooldownFrames: 0 },
  });
  const equipment = {
    revision: 0,
    ownedWeaponIds: [7, 8, 8],
    technologyWeaponIds: [],
    additionalArmaments: [channel, channel],
    marketAdjustment: 0,
  };
  return parseWorldState({
    ...base,
    entities: base.entities.map(entity => (entity.id === base.playerEntityId ? { ...entity, equipment } : entity)),
  });
}

describe('production ownership and invariants', () => {
  it('runs with development checks off', () => {
    expect(isDevelopmentChecks()).toBe(false);
  });

  it('rejects negative experience assignments', () => {
    const { world } = demoWorld();
    expect(() => applyProgressionAssignment(world, { pathfinding: -1 }, game.definition.progression)).toThrow();
    expect(world.progression!.experience.pathfinding).toBe(0);
  });

  it('rejects progression sums that overflow', () => {
    const { world } = demoWorld();
    const maximum = applyProgressionDelta(
      world,
      { experience: { pathfinding: Number.MAX_VALUE }, tallies: {} },
      game.definition.progression
    );
    expect(() =>
      applyProgressionDelta(
        maximum,
        { experience: { pathfinding: Number.MAX_VALUE }, tallies: {} },
        game.definition.progression
      )
    ).toThrow();
  });

  it('copies tick inputs the caller may keep', () => {
    const world = equippedWorld();
    const equipment = selectPlayerEntity(world).equipment!;
    const firstChannel = { ...channel, cooldownRemainingFrames: 2 };
    const suppliedEquipment = { ...equipment, additionalArmaments: [firstChannel, { ...channel }] as const };
    const suppliedStatus = { cloaked: false, hitFlag: 1, engineDisabledFrames: 4 };
    const next = commitWorldTick(world, {
      playerMovement: selectPlayerMovementState(world),
      equipment: suppliedEquipment,
      specialStatus: suppliedStatus,
    });

    // Plain JavaScript callers can write through the read-only types.
    (firstChannel as { cooldownRemainingFrames: number }).cooldownRemainingFrames = 99;
    suppliedStatus.engineDisabledFrames = 99;

    const player = selectPlayerEntity(next);
    expect(player.equipment!.additionalArmaments[0]!.cooldownRemainingFrames).toBe(2);
    expect(player.specialStatus.engineDisabledFrames).toBe(4);
  });

  it('gives equipment views their own technology array', () => {
    // The courier start carries equipment in the demo content.
    const { store, world } = demoWorld('courier');
    const view = selectEquipmentView(store.getState(), game)!;
    expect(view.technologyWeaponIds).toEqual(selectPlayerEntity(world).equipment!.technologyWeaponIds);
    expect(view.technologyWeaponIds).not.toBe(selectPlayerEntity(world).equipment!.technologyWeaponIds);
  });
});
