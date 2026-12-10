/** World ownership, stable identity and atomic-update contracts. */
import { describe, expect, it, vi } from 'vitest';
import { createStartingWorld } from '../../src/simulation/model/world-construction';
import { commitWorld, parseWorldState, type WorldState } from '../../src/simulation/model/world-schema';
import {
  commitWorldTick,
  removeWorldEntity,
  selectPlayerEntity,
  selectPlayerMovementState,
  selectSelectableWorldEntities,
  selectSelectedWorldTarget,
  selectWorldTarget,
  WorldStateSchema,
  type PrimaryWeaponState,
} from '../../src/simulation/model/world-state';

const player = {
  entityDefinitionId: 9,
  systemId: 3,
  position: { x: 4, y: -2 },
  rotationDegrees: 15,
  speedPerFrame: -1,
  flightMode: 'impulse' as const,
  hull: 20,
  shields: 10,
  energy: 8,
  notice: null,
  resources: { fuel: 2 },
  repairing: false,
};
const initialDate = { major: 1, minor: 1 };

/** Historical targets need not remain live after a shot has been accepted. */
const acceptedArmament: PrimaryWeaponState = {
  weaponDefinitionId: 7,
  cooldownRemainingFrames: 2,
  shotSequence: 1,
  resolvedShotSequence: 0,
  lastAcceptedShot: { sequence: 1, weaponDefinitionId: 7, targetEntityId: 'entity-99', tick: 1 },
};

function createArmedWorld() {
  return createStartingWorld({
    initialDate,
    player,
    initialPrimaryWeapon: {
      weaponDefinitionId: 7,
      initialCooldownFrames: 0,
    },
  });
}

describe('world state', () => {
  it('asserts and freezes the original world candidate in development', () => {
    const world = createArmedWorld();
    const candidate = { ...world, date: { ...world.date } };
    expect(commitWorld(candidate)).toBe(candidate);
    expect(Object.isFrozen(candidate.date)).toBe(true);

    const { npcBeamEvents, ...missingDefault } = world;
    expect(parseWorldState(missingDefault).npcBeamEvents).toEqual(npcBeamEvents);
    expect(() => commitWorld(missingDefault as WorldState)).toThrow('supply all defaults');
    expect(Object.isFrozen(missingDefault)).toBe(false);
    expect(() => commitWorld({ ...world, playerEntityId: 'entity-99' })).toThrow();
  });

  it('returns the original world candidate without parsing or freezing in production', async () => {
    const candidate = { ...createArmedWorld() };
    // The development flag is read at module load, so load a production copy.
    vi.stubEnv('DEV', false);
    vi.resetModules();
    try {
      const production = await import('../../src/simulation/model/world-schema');
      const parse = vi.spyOn(production.WorldStateSchema, 'parse');
      expect(production.commitWorld(candidate)).toBe(candidate);
      expect(parse).not.toHaveBeenCalled();
      expect(Object.isFrozen(candidate)).toBe(false);
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it('composes one frozen player entity with runtime identity separate from its definition', () => {
    const world = createStartingWorld({ initialDate, player });

    expect(world).toMatchObject({ tick: 0, nextEntitySequence: 2, playerEntityId: 'entity-1' });
    expect(world.entities[0]).toMatchObject({ id: 'entity-1', definitionId: 9, kind: 'player-ship' });
    expect(selectPlayerMovementState(world)).toEqual({
      position: player.position,
      rotationDegrees: player.rotationDegrees,
      speedPerFrame: player.speedPerFrame,
      flightMode: player.flightMode,
      energy: player.energy,
      notice: player.notice,
      repairing: player.repairing,
    });
    expect(selectPlayerEntity(world).condition).toMatchObject({ hull: 20, shields: 10 });
    expect(selectPlayerEntity(world).inventory.resources).toEqual({ fuel: 2 });
    expect(selectPlayerEntity(world).location.position).not.toBe(player.position);
    expect(selectPlayerEntity(world).inventory.resources).not.toBe(player.resources);
    expect(Object.isFrozen(world.entities[0]!.location.position)).toBe(true);
    expect(Object.isFrozen(selectPlayerEntity(world).inventory.resources)).toBe(true);
    expect(selectPlayerEntity(world).feedback.notice).toBeNull();
  });

  it('commits one movement result without changing runtime identity', () => {
    const world = createStartingWorld({ initialDate, player });
    const priorPlayer = selectPlayerEntity(world);
    const next = commitWorldTick(world, {
      playerMovement: { ...selectPlayerMovementState(world), position: { x: 5, y: -4 }, speedPerFrame: -2 },
    });
    const nextPlayer = selectPlayerEntity(next);

    expect(next.tick).toBe(1);
    expect(next.playerEntityId).toBe(world.playerEntityId);
    expect(next.entities[0]!.id).toBe(world.entities[0]!.id);
    expect(selectPlayerMovementState(next)).toMatchObject({ position: { x: 5, y: -4 }, speedPerFrame: -2 });
    expect(selectPlayerMovementState(world)).toMatchObject({ position: { x: 4, y: -2 }, speedPerFrame: -1 });
    expect(nextPlayer.definitionId).toBe(priorPlayer.definitionId);
    expect(nextPlayer.location.systemId).toBe(priorPlayer.location.systemId);
    expect(nextPlayer.condition).toMatchObject({ hull: 20, shields: 10, repairing: false });
    expect(nextPlayer.inventory).toBe(priorPlayer.inventory);
  });

  it('commits a routine tick without parsing the complete world', () => {
    const world = createArmedWorld();
    const parse = vi.spyOn(WorldStateSchema, 'parse');
    try {
      commitWorldTick(world, { playerMovement: selectPlayerMovementState(world) });
      expect(parse).not.toHaveBeenCalled();
    } finally {
      parse.mockRestore();
    }
  });

  it('commits a module notice with movement and freezes it in the player component', () => {
    const world = createStartingWorld({ initialDate, player });
    const notice = { sequence: 1, code: 'test-alert', message: 'Test notice.' };
    const next = commitWorldTick(world, {
      playerMovement: { ...selectPlayerMovementState(world), energy: 0, notice },
    });
    expect(selectPlayerEntity(next).feedback.notice).toEqual(notice);
    expect(selectPlayerMovementState(next).notice).toEqual(notice);
    expect(selectPlayerEntity(world).feedback.notice).toBeNull();
    expect(Object.isFrozen(selectPlayerEntity(next).feedback.notice)).toBe(true);
    expect(
      WorldStateSchema.safeParse({
        ...next,
        entities: next.entities.map(entity =>
          entity.kind === 'player-ship' ? { ...entity, feedback: { notice: { ...notice, message: '' } } } : entity
        ),
      }).success
    ).toBe(false);
  });

  it.each<{ name: string; overrides: Partial<PrimaryWeaponState> }>([
    { name: 'accepted sequence without a shot', overrides: { lastAcceptedShot: null } },
    { name: 'shot without an accepted sequence', overrides: { shotSequence: 0 } },
    { name: 'resolution beyond acceptance', overrides: { resolvedShotSequence: 2 } },
    {
      name: 'latest shot sequence mismatch',
      overrides: {
        lastAcceptedShot: { ...acceptedArmament.lastAcceptedShot!, sequence: 2 },
      },
    },
    {
      name: 'latest shot weapon mismatch',
      overrides: {
        lastAcceptedShot: { ...acceptedArmament.lastAcceptedShot!, weaponDefinitionId: 8 },
      },
    },
    { name: 'shot with no equipped weapon', overrides: { weaponDefinitionId: null } },
    {
      name: 'shot from a future tick',
      overrides: {
        lastAcceptedShot: { ...acceptedArmament.lastAcceptedShot!, tick: 2 },
      },
    },
  ])('rejects $name at both world boundaries without partial changes', ({ overrides }) => {
    const world = createArmedWorld();
    const priorPlayer = selectPlayerEntity(world);
    const before = structuredClone(world);
    const armament = { ...acceptedArmament, ...overrides };
    const candidate = {
      ...world,
      tick: 1,
      entities: world.entities.map(entity => (entity.kind === 'player-ship' ? { ...entity, armament } : entity)),
    };

    expect(WorldStateSchema.safeParse(candidate).success).toBe(false);
    expect(() =>
      commitWorldTick(world, {
        playerMovement: { ...selectPlayerMovementState(world), energy: 0, position: { x: 900, y: 700 } },
        randomState: 42,
        cameraZoom: 2,
        armament,
      })
    ).toThrow('Primary weapon shot history is inconsistent.');
    expect(world).toEqual(before);
    expect(selectPlayerEntity(world)).toBe(priorPlayer);
    expect(Object.isFrozen(armament)).toBe(false);
  });

  it('accepts unresolved, resolved and retained history at the completed tick', () => {
    const world = createArmedWorld();
    const armament = { ...acceptedArmament, lastAcceptedShot: { ...acceptedArmament.lastAcceptedShot! } };
    const accepted = commitWorldTick(world, {
      playerMovement: { ...selectPlayerMovementState(world), energy: 6 },
      armament,
    });
    const published = selectPlayerEntity(accepted).armament;
    expect(WorldStateSchema.safeParse(accepted).success).toBe(true);
    expect(published).toEqual(acceptedArmament);
    expect(Object.isFrozen(published.lastAcceptedShot)).toBe(true);
    expect(published).not.toBe(armament);
    expect(published.lastAcceptedShot).not.toBe(armament.lastAcceptedShot);
    // Publication owns shot history even when the caller retains its input.
    armament.lastAcceptedShot!.tick = 99;
    expect(published.lastAcceptedShot!.tick).toBe(1);

    const resolved = commitWorldTick(accepted, {
      playerMovement: selectPlayerMovementState(accepted),
      armament: { ...published, resolvedShotSequence: 1, cooldownRemainingFrames: 1 },
    });
    const retained = commitWorldTick(resolved, { playerMovement: selectPlayerMovementState(resolved) });
    const firedAgain = commitWorldTick(retained, {
      playerMovement: selectPlayerMovementState(retained),
      armament: {
        ...published,
        shotSequence: 2,
        resolvedShotSequence: 2,
        lastAcceptedShot: { ...published.lastAcceptedShot!, sequence: 2, tick: 4 },
      },
    });
    [resolved, retained, firedAgain].forEach(next => {
      expect(WorldStateSchema.safeParse(next).success).toBe(true);
    });
    expect(selectPlayerEntity(retained).armament.lastAcceptedShot!.tick).toBe(1);
    expect(selectPlayerEntity(firedAgain).armament.resolvedShotSequence).toBe(2);
    expect(selectPlayerEntity(world).armament.shotSequence).toBe(0);
  });

  it('preserves tick-only restrictions beyond the shared world history invariant', () => {
    const world = createArmedWorld();
    const resolved = commitWorldTick(world, {
      playerMovement: selectPlayerMovementState(world),
      armament: { ...acceptedArmament, resolvedShotSequence: 1 },
    });
    const movement = selectPlayerMovementState(resolved);
    expect(() =>
      commitWorldTick(resolved, {
        playerMovement: movement,
        armament: selectPlayerEntity(world).armament,
      })
    ).toThrow('cannot roll back primary-weapon history');
    expect(() =>
      commitWorldTick(resolved, {
        playerMovement: movement,
        armament: acceptedArmament,
      })
    ).toThrow('cannot roll back primary-weapon history');
    expect(() =>
      commitWorldTick(world, {
        playerMovement: selectPlayerMovementState(world),
        armament: {
          ...acceptedArmament,
          shotSequence: 2,
          lastAcceptedShot: { ...acceptedArmament.lastAcceptedShot!, sequence: 2 },
        },
      })
    ).toThrow('at most one primary shot');
    expect(() =>
      commitWorldTick(world, {
        playerMovement: selectPlayerMovementState(world),
        armament: { ...selectPlayerEntity(world).armament, weaponDefinitionId: 8 },
      })
    ).toThrow('cannot replace the equipped primary weapon');
  });

  it('rejects fields outside movement ownership and ordinary removal of the active player', () => {
    const world = createStartingWorld({ initialDate, player });
    const invalidMovement = { ...selectPlayerMovementState(world), systemId: 4 };
    const before = selectPlayerEntity(world);

    expect(() => commitWorldTick(world, { playerMovement: invalidMovement })).toThrow();
    expect(selectPlayerEntity(world)).toBe(before);
    expect(() =>
      commitWorldTick(world, {
        playerMovement: { ...selectPlayerMovementState(world), repairing: true },
      })
    ).toThrow('cannot change the player repair state');
    expect(() => removeWorldEntity(world, world.playerEntityId)).toThrow('death-flow');
    expect(removeWorldEntity(world, 'entity-99')).toBe(world);
  });

  it('exposes a frozen focused movement projection without leaking mutable world state', () => {
    const world = createStartingWorld({ initialDate, player });
    const movement = selectPlayerMovementState(world);

    expect(Object.isFrozen(movement)).toBe(true);
    expect(Object.isFrozen(movement.position)).toBe(true);
    expect(() => {
      (movement.position as { x: number }).x = 999;
    }).toThrow();
    expect(selectPlayerEntity(world).location.position.x).toBe(4);
  });

  it('rejects allocator state that could reuse an allocated runtime ID', () => {
    const world = { ...structuredClone(createStartingWorld({ initialDate, player })), nextEntitySequence: 1 };

    expect(WorldStateSchema.safeParse(world).success).toBe(false);
  });

  it('rejects duplicate or missing authoritative runtime identities', () => {
    const world = createStartingWorld({ initialDate, player });
    const duplicate = {
      ...structuredClone(world),
      nextEntitySequence: 3,
      entities: [world.entities[0], { ...world.entities[0] }],
    };

    expect(WorldStateSchema.safeParse(duplicate).success).toBe(false);
    expect(WorldStateSchema.safeParse({ ...world, playerEntityId: 'entity-99' }).success).toBe(false);
  });

  it('validates one target and clears it when that entity is removed', () => {
    const system = {
      id: 3,
      name: 'Test',
      governmentId: 1,
      opposingGovernmentId: null,
      initialStrength: 0,
      initialPopulationBillions: 0,
      priceVariationFactor: 0,
      mapPosition: null,
      arrival: {
        position: { x: 0, y: 0 },
        rotationDegrees: 0,
        speedPerFrame: 0,
        flightMode: 'impulse',
        status: 'authored',
      },
      planet: {
        placement: { position: { x: 0, y: 0 }, status: 'authored' },
        visualTypeId: 1,
        surfaceTypeId: 1,
        description: 'Test planet',
        displayScalePercent: 100,
        hasNebula: false,
        hasAsteroids: false,
        offeredEntityDefinitionIds: [9, 9, 9, 9, 9, 9],
      },
      stations: [
        {
          id: 'test-station',
          name: 'Test Station',
          structureDefinitionId: 10,
          positionOffset: { x: 10, y: 20 },
          rotationDegrees: 0,
          destinationSystemId: null,
        },
      ],
    };
    const world = createStartingWorld({ initialDate, player, system });
    expect(world.selectedTargetEntityId).toBeNull();
    expect(() => selectWorldTarget(world, 'entity-1')).toThrow('not a selectable target');
    expect(() => selectWorldTarget(world, 'entity-2')).toThrow('not a selectable target');
    expect(() => selectWorldTarget(world, 'entity-99')).toThrow('not a selectable target');
    const selected = selectWorldTarget(world, 'entity-3');
    expect(selected.selectedTargetEntityId).toBe('entity-3');
    expect(selectSelectableWorldEntities(selected).map(entity => entity.id)).toEqual(['entity-3']);
    expect(selectSelectedWorldTarget(selected)?.id).toBe('entity-3');
    expect(selected.tick).toBe(world.tick);
    expect(selected.entities).toBe(world.entities);
    expect(selectWorldTarget(selected, 'entity-3')).toBe(selected);
    expect(WorldStateSchema.safeParse({ ...selected, selectedTargetEntityId: 'entity-99' }).success).toBe(false);
    const removed = removeWorldEntity(selected, 'entity-3');
    expect(removed.selectedTargetEntityId).toBeNull();
    expect(selectSelectedWorldTarget(removed)).toBeNull();
    expect(removed.entities.some(entity => entity.id === 'entity-3')).toBe(false);
  });

  it('restarts with the same deterministic ID in an isolated new world', () => {
    const first = createStartingWorld({ initialDate, player });
    const second = createStartingWorld({ initialDate, player });

    expect(second.playerEntityId).toBe('entity-1');
    expect(second).toEqual(first);
    expect(second).not.toBe(first);
    expect(second.entities[0]).not.toBe(first.entities[0]);
  });
});
