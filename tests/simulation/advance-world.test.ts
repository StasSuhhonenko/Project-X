/** Pure tick orchestration and the store's single-publication integration. */
import { describe, expect, it, vi } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule, type GameModule } from '../../src/content/game-module';
import { advanceWorld } from '../../src/simulation/features/advance-world';
import { updatePrimaryWeapon } from '../../src/simulation/features/primary-weapon';
import { createStartingWorld } from '../../src/simulation/model/world-construction';
import {
  commitWorldTick,
  selectNpcMovementState,
  selectPlayerEntity,
  selectPlayerMovementState,
  selectWorldTarget,
  type WorldState,
} from '../../src/simulation/model/world-state';

const idle = { accelerate: false, decelerate: false, turnLeft: false, turnRight: false };

function createArmedModule(ruleOverrides: Partial<typeof rules> = {}): GameModule {
  const authored = {
    ...demo,
    content: {
      ...demo.content,
      entityDefinitions: [
        { ...demo.content.entityDefinitions[0]!, startingWeaponIds: [9, null, null] },
        ...demo.content.entityDefinitions.slice(1),
      ],
      weaponDefinitions: [
        ...demo.content.weaponDefinitions,
        {
          id: 9,
          name: 'Survey Pulse',
          description: 'A short-range independent test pulse.',
          minimumSizeClass: 1,
          energyCost: 2,
          baseDamage: 1,
          cooldownFrames: 3,
          basePrice: 10,
        },
      ],
    },
    starts: demo.starts.map(start => ({
      ...start,
      npcSpawn: { shipDefinitionId: 1, governmentId: 1, encounterId: 'station-patrol', seed: 7 },
    })),
  };
  return createGameModule(authored, { ...rules, ...ruleOverrides });
}

function createSelectedWorld(gameModule: GameModule): WorldState {
  const start = gameModule.definition.starts[0]!;
  const system = gameModule.definition.systems.find(candidate => candidate.id === start.player.systemId)!;
  const vessel = gameModule.catalog.getShipDefinition(start.player.entityDefinitionId)!;
  const weaponId = vessel.startingWeaponIds[0]!;
  const weapon = gameModule.catalog.getWeaponDefinition(weaponId)!;
  const npcVessel = gameModule.catalog.getShipDefinition(start.npcSpawn!.shipDefinitionId)!;
  const world = createStartingWorld({
    initialDate: demo.calendar.initialDate,
    player: start.player,
    system,
    npcSpawn: start.npcSpawn,
    initialPrimaryWeapon: {
      weaponDefinitionId: weapon.id,
      initialCooldownFrames: weapon.cooldownFrames,
    },
    createStartingNpc: gameModule.rules.createStartingNpc,
    npcDurability: {
      hull: npcVessel.maximumHull,
      shields: npcVessel.maximumShields,
    },
  });
  const npc = world.entities.find(entity => entity.kind === 'npc-ship')!;
  return selectWorldTarget(world, npc.id);
}

const tick = (gameModule: GameModule, world: WorldState, controls: unknown): WorldState =>
  advanceWorld({
    world,
    controls,
    zoomLevels: gameModule.definition.gameplayZoomLevels,
    definitions: gameModule.catalog,
    rules: gameModule.rules,
    systems: gameModule.definition.systems,
  });

describe('advanceWorld', () => {
  it('runs the established rule order and returns one new immutable tick', () => {
    const calls: string[] = [];
    const gameModule = createArmedModule({
      updatePlayerMovement: (...parameters) => {
        calls.push('player-movement');
        return rules.updatePlayerMovement(...parameters);
      },
      evaluatePrimaryFire: (...parameters) => {
        calls.push('primary-fire');
        return rules.evaluatePrimaryFire(...parameters);
      },
      resolvePrimaryHit: (...parameters) => {
        calls.push('primary-hit');
        return rules.resolvePrimaryHit(...parameters);
      },
      updateNpcMovement: (...parameters) => {
        calls.push('npc-movement');
        return rules.updateNpcMovement(...parameters);
      },
    });
    let world = createSelectedWorld(gameModule);
    Array.from({ length: 3 }).forEach(() => {
      world = tick(gameModule, world, idle);
    });
    calls.length = 0;
    const before = world;

    const next = tick(gameModule, before, { ...idle, firePrimary: true, zoomOut: true });

    // C10b: retaliation emits an immediate incoming hit before NPC movement.
    expect(calls).toEqual(['player-movement', 'primary-fire', 'primary-hit', 'primary-hit', 'npc-movement']);
    expect(next.tick).toBe(before.tick + 1);
    expect(next.cameraZoom).toBe(1.5);
    expect(selectPlayerEntity(next).armament.shotSequence).toBe(1);
    expect(selectPlayerEntity(next).armament.resolvedShotSequence).toBe(1);
    expect(next.entities.find(entity => entity.kind === 'npc-ship')?.condition).toEqual({ hull: 80, shields: 24 });
    expect(before.tick).toBe(3);
    expect(selectPlayerEntity(before).armament.shotSequence).toBe(0);
    expect(Object.isFrozen(next)).toBe(true);
  });

  it('validates a command before invoking any module rule', () => {
    const updatePlayerMovement = vi.fn(rules.updatePlayerMovement);
    const updateNpcMovement = vi.fn(rules.updateNpcMovement);
    const evaluatePrimaryFire = vi.fn(rules.evaluatePrimaryFire);
    const gameModule = createArmedModule({ updatePlayerMovement, updateNpcMovement, evaluatePrimaryFire });
    const world = createSelectedWorld(gameModule);

    expect(() => tick(gameModule, world, { ...idle, unexpectedControl: true })).toThrow();
    expect(updatePlayerMovement).not.toHaveBeenCalled();
    expect(updateNpcMovement).not.toHaveBeenCalled();
    expect(evaluatePrimaryFire).not.toHaveBeenCalled();
    expect(world.tick).toBe(0);
  });

  it('returns no result and leaves the prior world intact for invalid NPC output', () => {
    const gameModule = createArmedModule({
      updateNpcMovement: (...parameters) => {
        const result = rules.updateNpcMovement(...parameters);
        return { ...result, movement: { ...result.movement, id: 'entity-99' } };
      },
    });
    const world = createSelectedWorld(gameModule);
    const snapshot = structuredClone(world);

    expect(() => tick(gameModule, world, idle)).toThrow();
    expect(world).toEqual(snapshot);
    expect(world.tick).toBe(0);
  });

  it('rejects missing, duplicate, malformed and non-NPC update identities atomically', () => {
    const gameModule = createArmedModule();
    const world = createSelectedWorld(gameModule);
    const npc = world.entities.find(entity => entity.kind === 'npc-ship')!;
    const update = { id: npc.id, movement: selectNpcMovementState(npc) };
    const commit = (npcUpdates: readonly (typeof update)[]) =>
      commitWorldTick(world, {
        playerMovement: selectPlayerMovementState(world),
        npcUpdates,
      });

    expect(() => commit([])).toThrow('exactly one update');
    expect(() => commit([update, update])).toThrow('Duplicate NPC update');
    expect(() => commit([{ ...update, id: 'invalid' }])).toThrow();
    expect(() => commit([{ ...update, id: 'entity-3' }])).toThrow('existing ship');
    expect(world.tick).toBe(0);
    expect(world.entities.find(entity => entity.id === npc.id)).toBe(npc);
  });

  it('rejects movement output outside its focused component ownership', () => {
    const gameModule = createArmedModule({
      updatePlayerMovement: (...parameters) => ({
        ...rules.updatePlayerMovement(...parameters),
        systemId: 999,
      }),
    });
    const world = createSelectedWorld(gameModule);

    expect(() => tick(gameModule, world, idle)).toThrow();
    expect(world.tick).toBe(0);
    expect(selectPlayerEntity(world).location.systemId).toBe(demo.starts[0]!.player.systemId);
  });

  it('evaluates the equipped weapon without reusing the vessel starting-loadout slot', () => {
    const gameModule = createArmedModule();
    let world = createSelectedWorld(gameModule);
    Array.from({ length: 3 }).forEach(() => {
      world = tick(gameModule, world, idle);
    });
    const vessel = gameModule.catalog.getShipDefinition(selectPlayerEntity(world).definitionId)!;
    const weapon = gameModule.catalog.getWeaponDefinition(9)!;

    const result = updatePrimaryWeapon(
      world,
      selectPlayerMovementState(world),
      { ...vessel, startingWeaponIds: [null, null, null] },
      weapon,
      true,
      world.cameraZoom,
      gameModule.rules
    );

    expect(result.armament).toMatchObject({ weaponDefinitionId: 9, shotSequence: 1 });
    expect(result.playerMovement.energy).toBe(selectPlayerMovementState(world).energy - weapon.energyCost);
  });

  it('rejects module-authored healing and leaves the input world unchanged', () => {
    const gameModule = createArmedModule({
      resolvePrimaryHit: context => ({
        ...context.target.condition,
        shields: context.target.condition.shields + 1,
      }),
    });
    let world = createSelectedWorld(gameModule);
    Array.from({ length: 3 }).forEach(() => {
      world = tick(gameModule, world, idle);
    });
    const before = world;

    expect(() => tick(gameModule, before, { ...idle, firePrimary: true })).toThrow('cannot increase target durability');
    expect(world).toBe(before);
    expect(world.tick).toBe(3);
  });

  it('lets the store publish once on success and not at all on failure', () => {
    const gameModule = createArmedModule();
    const store = createAppStore(gameModule);
    store.getState().startGame('surveyor');
    const successfulNotifications = vi.fn();
    const unsubscribe = store.subscribe(successfulNotifications);

    store.getState().advanceWorld(idle);

    expect(successfulNotifications).toHaveBeenCalledOnce();
    expect(store.getState().world?.tick).toBe(1);
    unsubscribe();

    const invalidModule = createArmedModule({
      updateNpcMovement: (...parameters) => {
        const result = rules.updateNpcMovement(...parameters);
        return { ...result, movement: { ...result.movement, targetEntityId: 'entity-99' } };
      },
    });
    const invalidStore = createAppStore(invalidModule);
    invalidStore.getState().startGame('surveyor');
    const failedNotifications = vi.fn();
    invalidStore.subscribe(failedNotifications);
    const before = invalidStore.getState().world;

    expect(() => invalidStore.getState().advanceWorld(idle)).toThrow();
    expect(failedNotifications).not.toHaveBeenCalled();
    expect(invalidStore.getState().world).toBe(before);
  });
});
