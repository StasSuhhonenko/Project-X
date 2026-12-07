/** S10 command/cooldown acceptance against the staged Type X Phaser. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { advanceWorld } from '@engine/simulation/features/advance-world';
import { updatePrimaryWeapon } from '@engine/simulation/features/primary-weapon';
import { selectPlayerEntity, selectPlayerMovementState, WorldStateSchema } from '@engine/simulation/model/world-state';
import { rules } from '../rules';
import { withoutVisitTraffic } from './isolated-traffic';
import { nonEncounterNpcs } from './population';
import { withSeededRunabout } from './seeded-runabout';

const staged = withSeededRunabout(JSON.parse(readFileSync('modules/bm1/public/game/module.json', 'utf8')));
const module = createGameModule(staged, withoutVisitTraffic(rules));
const idle = { accelerate: false, decelerate: false, turnLeft: false, turnRight: false };
const create = () => {
  const store = createAppStore(module);
  store.getState().startGame('earth-officer');
  return store;
};
// The authored Runabout; C10a visit encounter ships are not the fixture target.
const npcId = (store: ReturnType<typeof create>) => nonEncounterNpcs(store.getState().world!)[0]!.id;

const evaluate = (
  player: Parameters<typeof rules.updatePlayerMovement>[0],
  vessel: ReturnType<typeof module.catalog.getShipDefinition> & {},
  weapon: ReturnType<typeof module.catalog.getWeaponDefinition> & {},
  targetPosition: Readonly<{ x: number; y: number }>,
  cameraZoom: number
) =>
  rules.evaluatePrimaryFire({
    player: {
      position: player.position,
      energy: player.energy,
      repairing: player.repairing,
      flightMode: player.flightMode,
    },
    vessel: { sizeClass: vessel.sizeClass },
    weapon: { id: weapon.id, energyCost: weapon.energyCost, cooldownFrames: weapon.cooldownFrames },
    target: { position: targetPosition },
    cameraZoom,
  });

describe('BM1 primary phaser command', () => {
  it('equips the recovered primary, waits its initial charge and fires once', () => {
    const store = create();
    expect(selectPlayerEntity(store.getState().world!).armament).toMatchObject({
      weaponDefinitionId: 1,
      cooldownRemainingFrames: 8,
      shotSequence: 0,
    });
    Array.from({ length: 8 }).forEach(() => store.getState().advanceWorld(idle));
    store.getState().selectTarget(npcId(store));
    store.getState().advanceWorld({ ...idle, firePrimary: true });
    const world = store.getState().world!;
    const player = selectPlayerEntity(world);
    const hitNpc = world.entities.find(entity => entity.kind === 'npc-ship')!;
    expect(player.armament).toMatchObject({
      cooldownRemainingFrames: 39,
      shotSequence: 1,
      lastAcceptedShot: { sequence: 1, weaponDefinitionId: 1, targetEntityId: npcId(store), tick: 9 },
      resolvedShotSequence: 1,
    });
    expect(player.condition.energy).toBe(95);
    expect(hitNpc.condition).toEqual({ hull: 50, shields: 47 });
    expect(WorldStateSchema.parse(world)).toBeDefined();
    store.getState().advanceWorld({ ...idle, firePrimary: true });
    expect(selectPlayerEntity(store.getState().world!).armament).toMatchObject({
      shotSequence: 1,
      cooldownRemainingFrames: 38,
    });
    expect(store.getState().world!.entities.find(entity => entity.kind === 'npc-ship')!.condition).toEqual({
      hull: 50,
      shields: 47,
    });
    Array.from({ length: 38 }).forEach(() => store.getState().advanceWorld(idle));
    expect(selectPlayerEntity(store.getState().world!).armament.cooldownRemainingFrames).toBe(0);
    store.getState().advanceWorld({ ...idle, firePrimary: true });
    expect(selectPlayerEntity(store.getState().world!).armament.shotSequence).toBe(2);
    expect(store.getState().world!.entities.find(entity => entity.kind === 'npc-ship')!.condition).toEqual({
      hull: 50,
      shields: 44,
    });
  });

  it('leaves energy and shot history unchanged for absent or station targets', () => {
    const fire = create();
    const idleStore = create();
    fire.getState().advanceWorld({ ...idle, firePrimary: true });
    idleStore.getState().advanceWorld(idle);
    expect(selectPlayerEntity(fire.getState().world!).armament).toEqual(
      selectPlayerEntity(idleStore.getState().world!).armament
    );
    expect(selectPlayerMovementState(fire.getState().world!).energy).toBe(
      selectPlayerMovementState(idleStore.getState().world!).energy
    );
    Array.from({ length: 7 }).forEach(() => fire.getState().advanceWorld(idle));
    const station = fire.getState().world!.entities.find(entity => entity.kind === 'station')!;
    fire.getState().selectTarget(station.id);
    fire.getState().advanceWorld({ ...idle, firePrimary: true });
    expect(selectPlayerEntity(fire.getState().world!).armament).toMatchObject({
      cooldownRemainingFrames: 0,
      shotSequence: 0,
      lastAcceptedShot: null,
    });
  });

  it('rejects range, strict energy boundary, repair and warp before cost or cooldown', () => {
    const store = create();
    const world = store.getState().world!;
    const player = selectPlayerMovementState(world);
    const vessel = module.catalog.getShipDefinition(selectPlayerEntity(world).definitionId)!;
    const weapon = module.catalog.getWeaponDefinition(1)!;
    const npc = world.entities.find(entity => entity.kind === 'npc-ship')!;
    expect(evaluate(player, vessel, weapon, { x: player.position.x + 400, y: player.position.y }, 1)).toBeNull();
    expect(evaluate({ ...player, energy: 5 }, vessel, weapon, npc.location.position, 1)).toBeNull();
    expect(evaluate({ ...player, repairing: true }, vessel, weapon, npc.location.position, 1)).toBeNull();
    expect(evaluate({ ...player, flightMode: 'warp' }, vessel, weapon, npc.location.position, 1)).toBeNull();
    expect(
      evaluate({ ...player, speedPerFrame: -20, flightMode: 'impulse' }, vessel, weapon, npc.location.position, 4)
    ).toEqual({ cooldownFramesBeforeEndOfTick: 40 });
    expect(evaluate(player, vessel, weapon, { x: player.position.x + 297.39, y: player.position.y }, 1)).not.toBeNull();
    expect(evaluate(player, vessel, weapon, { x: player.position.x + 297.4, y: player.position.y }, 1)).toBeNull();
    const ready = {
      ...structuredClone(world),
      entities: world.entities.map(entity =>
        entity.kind === 'player-ship'
          ? { ...entity, armament: { ...entity.armament, cooldownRemainingFrames: 0 } }
          : entity
      ),
    };
    const selected = { ...ready, selectedTargetEntityId: npc.id } as typeof world;
    const result = updatePrimaryWeapon(selected, { ...player, energy: 5 }, vessel, weapon, true, 1, rules);
    expect(result.playerMovement.energy).toBe(5);
    expect(result.armament.shotSequence).toBe(0);
    expect(result.armament.cooldownRemainingFrames).toBe(0);
  });

  it('uses size-scaled shield-first damage and carries overflow into hull', () => {
    expect(
      rules.resolvePrimaryHit({
        attacker: { sizeClass: 2 },
        weapon: { id: 1, baseDamage: 3 },
        target: { condition: { hull: 10, shields: 2 } },
      })
    ).toEqual({ hull: 6, shields: 0 });
  });

  it('removes the destroyed Runabout and its selection in the accepting tick', () => {
    const store = create();
    Array.from({ length: 8 }).forEach(() => store.getState().advanceWorld(idle));
    const current = store.getState().world!;
    const npc = current.entities.find(entity => entity.kind === 'npc-ship')!;
    const stagedForFinalHit = WorldStateSchema.parse({
      ...structuredClone(current),
      selectedTargetEntityId: npc.id,
      entities: current.entities.map(entity =>
        entity.id === npc.id ? { ...entity, condition: { hull: 3, shields: 0 } } : entity
      ),
    });

    const destroyed = advanceWorld({
      world: stagedForFinalHit,
      controls: { ...idle, firePrimary: true },
      zoomLevels: module.definition.gameplayZoomLevels,
      definitions: module.catalog,
      systems: module.definition.systems,
      lifecycle: module.definition.lifecycle,
      progression: module.definition.progression,
      rules,
    });

    expect(destroyed.tick).toBe(stagedForFinalHit.tick + 1);
    expect(destroyed.entities.some(entity => entity.id === npc.id)).toBe(false);
    expect(destroyed.selectedTargetEntityId).toBeNull();
    expect(selectPlayerEntity(destroyed).armament).toMatchObject({ shotSequence: 1, resolvedShotSequence: 1 });
    // C10c now settles the ordinary merchant through the universal death owner.
    // The death is presented (explosion, held hull) in the tick it belongs to.
    expect(destroyed.actorDeathEvents).toEqual([
      expect.objectContaining({ actorEntityId: npc.id, tick: destroyed.tick }),
    ]);
    // Its notice follows the explosion frames (sprite 868 frame 13), six ticks on.
    expect(selectPlayerEntity(destroyed).feedback.notice).toBeNull();
    expect(destroyed.scheduledNotices).toEqual([
      { dueTick: destroyed.tick + 6, notice: expect.objectContaining({ code: 'actor-destroyed' }) },
    ]);
  });

  it('consumes a missing accepted target without retrying its hit', () => {
    const store = create();
    const world = store.getState().world!;
    const armament = {
      ...selectPlayerEntity(world).armament,
      cooldownRemainingFrames: 39,
      shotSequence: 1,
      resolvedShotSequence: 0,
      lastAcceptedShot: {
        sequence: 1,
        weaponDefinitionId: 1,
        targetEntityId: 'entity-99',
        tick: 1,
      },
    };
    const pending = {
      ...world,
      entities: world.entities.map(actor => (actor.kind === 'player-ship' ? { ...actor, armament } : actor)),
    };
    const resolution = advanceWorld({
      world: pending,
      controls: idle,
      definitions: module.catalog,
      rules,
      zoomLevels: module.definition.gameplayZoomLevels,
      systems: module.definition.systems,
    });
    expect(selectPlayerEntity(resolution).armament.resolvedShotSequence).toBe(1);
    expect(nonEncounterNpcs(resolution).map(actor => actor.condition)).toEqual(
      nonEncounterNpcs(world).map(actor => actor.condition)
    );
    const repeated = advanceWorld({
      world: resolution,
      controls: idle,
      definitions: module.catalog,
      rules,
      zoomLevels: module.definition.gameplayZoomLevels,
      systems: module.definition.systems,
    });
    expect(selectPlayerEntity(repeated).armament.resolvedShotSequence).toBe(1);
    expect(nonEncounterNpcs(repeated).map(actor => actor.condition)).toEqual(
      nonEncounterNpcs(resolution).map(actor => actor.condition)
    );
  });

  it('does not accept another shot against an already-destroyed target', () => {
    const store = create();
    Array.from({ length: 8 }).forEach(() => store.getState().advanceWorld(idle));
    const current = store.getState().world!;
    const npc = current.entities.find(entity => entity.kind === 'npc-ship')!;
    const destroyed = {
      ...structuredClone(current),
      selectedTargetEntityId: npc.id,
      entities: current.entities.map(entity =>
        entity.id === npc.id ? { ...entity, condition: { hull: 0, shields: 0 } } : entity
      ),
    } as typeof current;
    const player = selectPlayerMovementState(destroyed);
    const vessel = module.catalog.getShipDefinition(selectPlayerEntity(destroyed).definitionId)!;
    const weapon = module.catalog.getWeaponDefinition(1)!;

    const result = updatePrimaryWeapon(destroyed, player, vessel, weapon, true, 1, rules);

    expect(result.armament).toMatchObject({ shotSequence: 0, resolvedShotSequence: 0 });
    expect(result.playerMovement.energy).toBe(player.energy);
  });

  it('keeps the world unchanged if a module returns an invalid cooldown', () => {
    const invalidModule = createGameModule(staged, {
      ...rules,
      evaluatePrimaryFire: () => ({ cooldownFramesBeforeEndOfTick: Number.NaN }),
    });
    const store = createAppStore(invalidModule);
    store.getState().startGame('earth-officer');
    Array.from({ length: 8 }).forEach(() => store.getState().advanceWorld(idle));
    store.getState().selectTarget(npcId(store));
    const before = store.getState().world;
    expect(() => store.getState().advanceWorld({ ...idle, firePrimary: true })).toThrow(
      'invalid primary-weapon cooldown'
    );
    expect(store.getState().world).toBe(before);
  });

  it('leaves the world unchanged when a module returns healing as hit damage', () => {
    const invalidModule = createGameModule(staged, {
      ...rules,
      resolvePrimaryHit: context => ({
        ...context.target.condition,
        shields: context.target.condition.shields + 1,
      }),
    });
    const store = createAppStore(invalidModule);
    store.getState().startGame('earth-officer');
    Array.from({ length: 8 }).forEach(() => store.getState().advanceWorld(idle));
    store.getState().selectTarget(npcId(store));
    const before = store.getState().world;
    expect(() => store.getState().advanceWorld({ ...idle, firePrimary: true })).toThrow(
      'cannot increase target durability'
    );
    expect(store.getState().world).toBe(before);
  });

  it('orders player movement, primary-fire evaluation and NPC movement before one commit', () => {
    const calls: string[] = [];
    const orderedRules = {
      ...rules,
      updatePlayerMovement: (...parameters: Parameters<typeof rules.updatePlayerMovement>) => {
        calls.push('player-movement');
        return rules.updatePlayerMovement(...parameters);
      },
      evaluatePrimaryFire: (...parameters: Parameters<typeof rules.evaluatePrimaryFire>) => {
        calls.push('primary-fire');
        return rules.evaluatePrimaryFire(...parameters);
      },
      resolvePrimaryHit: (...parameters: Parameters<typeof rules.resolvePrimaryHit>) => {
        calls.push('primary-hit');
        return rules.resolvePrimaryHit(...parameters);
      },
      updateNpcMovement: (...parameters: Parameters<typeof rules.updateNpcMovement>) => {
        calls.push('npc-movement');
        return rules.updateNpcMovement(...parameters);
      },
    };
    const store = createAppStore(createGameModule(staged, orderedRules));
    store.getState().startGame('earth-officer');
    Array.from({ length: 8 }).forEach(() => store.getState().advanceWorld(idle));
    store.getState().selectTarget(npcId(store));
    calls.length = 0;
    const before = store.getState().world!;

    store.getState().advanceWorld({ ...idle, firePrimary: true });

    // C10a: every NPC with a live target and working engines steers once, after
    // the player phase and before the single commit.
    const movers = before.entities.filter(
      entity =>
        entity.kind === 'npc-ship' &&
        entity.specialStatus.engineDisabledFrames === 0 &&
        entity.navigation.targetEntityId !== null &&
        before.entities.some(target => target.id === entity.navigation.targetEntityId)
    ).length;
    expect(movers).toBeGreaterThan(1);
    // C10b: retaliation fires an incoming beam in this same tick. Damage has
    // one owner, so each player-target NPC beam also calls resolvePrimaryHit.
    const incoming = store
      .getState()
      .world!.npcBeamEvents.filter(beam => beam.targetEntityId === before.playerEntityId).length;
    expect(incoming).toBe(1);
    expect(calls).toEqual([
      'player-movement',
      'primary-fire',
      'primary-hit',
      ...Array(incoming).fill('primary-hit'),
      ...Array(movers).fill('npc-movement'),
    ]);
    expect(store.getState().world!.tick).toBe(before.tick + 1);
    expect(selectPlayerEntity(store.getState().world!).armament.shotSequence).toBe(1);
  });

  it('replays seeded fire commands with identical energy, cooldown and shot IDs', () => {
    const replay = () => {
      const store = create();
      store.getState().selectTarget(npcId(store));
      return Array.from({ length: 90 }, (_, tick) => {
        store.getState().advanceWorld({ ...idle, firePrimary: tick % 17 < 3, turnRight: tick >= 20 && tick < 35 });
        const world = store.getState().world!;
        const player = selectPlayerEntity(world);
        const npc = world.entities.find(entity => entity.kind === 'npc-ship')!;
        return {
          energy: player.condition.energy,
          armament: player.armament,
          targetCondition: npc.condition,
          randomState: world.randomState,
        };
      });
    };
    expect(replay()).toEqual(replay());
  });
});
