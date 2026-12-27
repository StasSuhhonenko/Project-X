/** Check source decisions, draw order and BM1 incoming beams across save/restore. */
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { nextRandomInteger } from '@engine/random/seeded-random';
import { IDLE_PLAYER_CONTROLS as idle } from '@engine/simulation/commands/player-controls';
import type { NpcDecisionContext } from '@engine/simulation/contracts/npc-decision-rules';
import { advanceNpcCombat, applyPlayerShotResponse } from '@engine/simulation/features/npc-combat';
import { createNpcCombatState, freezeNpcMovementState } from '@engine/simulation/model/npc-state';
import { parseWorldState, selectPlayerEntity, type WorldState } from '@engine/simulation/model/world-state';
import {
  decideNpcCombat,
  planNpcCombat,
  respondToPlayerShot,
  respondToStandDownRequest,
} from '../features/combat/npc-combat-rules';
import { updateNpcMovement } from '../features/flight/navigation';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { sourceStageToWorld } from '../world/source-geometry';

const game = createGameModule(pack, rules);
const point = { x: 0, y: 0 };
function context(combat = false): NpcDecisionContext {
  return {
    self: {
      orderId: null,
      id: 'entity-3',
      definitionId: 33,
      kind: 'npc-ship',
      strengthPercent: 100,
      governmentId: 1,
      sizeClass: 4,
      maximumHull: 400,
      maximumShields: 600,
      weaponDefinitionIds: [1, 16, null],
      name: 'Probe',
      position: point,
      rotationDegrees: 0,
      speedPerFrame: 0,
      condition: { hull: 400, shields: 600 },
      engineDisabledFrames: 0,
      combat: { ...createNpcCombatState(), alert: combat ? 'combat' : 'peaceful' },
      targetEntityId: combat ? 'entity-1' : 'entity-2',
      targetOffset: point,
      hailEligible: false,
      randomState: 123,
    },
    player: {
      selectedTargetEntityId: null,
      id: 'entity-1',
      position: { x: 10, y: 10 },
      cloaked: false,
      condition: { hull: 50, shields: 50 },
    },
    planetEntityId: 'entity-2',
    planetPosition: { x: 10000, y: 10000 },
    slots: [null, null, null],
    slotCount: 3,
    entryActorSlotCount: 2,
    localGovernmentId: 1,
    opposingGovernmentId: 2,
    localStanding: 0,
    cameraZoom: 1,
    getWeaponDefinition: id => game.catalog.getWeaponDefinition(id),
  };
}
function scripted(values: number[] = []) {
  const queue = [...values];
  const bounds: number[] = [];
  return {
    bounds,
    draw: (bound: number) => {
      bounds.push(bound);
      const value = queue.shift() ?? 0;
      if (value < 0 || value >= bound) throw new Error(`Value ${value} outside random(${bound}).`);
      return value;
    },
  };
}
function plan(ctx: NpcDecisionContext, values: number[] = []) {
  const script = scripted(values);
  return { result: planNpcCombat(ctx, script.draw), bounds: script.bounds };
}
function wrap(ctx: NpcDecisionContext): NpcDecisionContext {
  return { ...ctx, self: { ...ctx.self, combat: { ...ctx.self.combat, scanCursor: ctx.slotCount + 1 } } };
}

describe('NPC faction hostility', () => {
  const enemyContext = (fighting = false, own = 1, other = 2): NpcDecisionContext => {
    const ctx = context(fighting);
    return {
      ...ctx,
      self: {
        ...ctx.self,
        governmentId: own,
        combat: { ...ctx.self.combat, scanCursor: 1, primaryWeaponTimer: 'inert' },
      },
      slots: [
        null,
        {
          id: 'entity-4',
          kind: 'npc-ship',
          governmentId: other,
          position: { x: 50, y: 50 },
          targetEntityId: ctx.player.id,
          alert: 'peaceful',
        },
        null,
      ],
    };
  };
  it.each([
    [1, 2],
    [2, 1],
    [16, 12],
    [12, 15],
  ])('implements predicate own=%s candidate=%s in both leads', (own, other) => {
    [false, true].forEach(fighting => {
      const ctx = enemyContext(fighting, own, other);
      const { result, bounds } = plan(ctx);
      expect(result.targetEntityId).toBe('entity-4');
      expect(result.actorWrites).toEqual([{ actorId: 'entity-4', targetEntityId: ctx.self.id, alert: 'combat' }]);
      expect(result.combat.alert).toBe('combat');
      expect(result.notice?.code ?? null).toBe(fighting ? null : 'npc-weapons-fire');
      expect(bounds).toEqual(fighting ? [50, 100, 10, 20] : [5000, 50]);
    });
  });
  it.each([false, true])('strict zoom2 range on each axis, fighting=%s', fighting => {
    const ctx = { ...enemyContext(fighting), cameraZoom: 2 };
    const edge = fighting ? 800 : 1600;
    ['x', 'y'].forEach(axis => {
      [edge - 0.01, edge, edge + 0.01].forEach(distance => {
        const candidate = ctx.slots[1]!;
        const { result } = plan({
          ...ctx,
          slots: [null, { ...candidate, position: { x: 0, y: 0, [axis]: distance } }],
        });
        expect(result.targetEntityId).toBe(distance < edge ? candidate.id : ctx.self.targetEntityId);
      });
    });
  });
  it('ignores empty, zero, self and one-past-end slots without enmity draws', () => {
    const ctx = enemyContext();
    [0, 2, 3].forEach(scanCursor => {
      const { result, bounds } = plan({ ...ctx, self: { ...ctx.self, combat: { ...ctx.self.combat, scanCursor } } });
      expect(result.actorWrites).toEqual([]);
      expect(bounds).toEqual([5000, 50]);
    });
    expect(plan({ ...ctx, slots: [null, { ...ctx.slots[1]!, id: ctx.self.id }] }).result.actorWrites).toEqual([]);
  });
  it('does not match null governments or fleet defense against another fleet ship', () => {
    const ctx = enemyContext();
    expect(plan({ ...ctx, localGovernmentId: null, opposingGovernmentId: null }).result.actorWrites).toEqual([]);
    expect(plan(enemyContext(false, 16, 16)).result.actorWrites).toEqual([]);
    const fleet = enemyContext(false, 16, 12);
    expect(
      plan({ ...fleet, slots: [null, { ...fleet.slots[1]!, targetEntityId: fleet.planetEntityId }] }).result.actorWrites
    ).toEqual([]);
    expect(plan(enemyContext(false, 15, 15)).result.actorWrites).toEqual([]);
  });
  it('accepts station candidates and merges enmity plus later reminders', () => {
    const ctx = enemyContext(true);
    expect(plan({ ...ctx, slots: [null, { ...ctx.slots[1]!, kind: 'station' }] }).result.actorWrites).toHaveLength(1);
    const { result } = plan(ctx, [0, 0, 1, 0]);
    expect(result.actorWrites).toEqual([{ actorId: 'entity-4', targetEntityId: ctx.self.id, alert: 'combat' }]);
  });
  it('merges enmity, rescue and reminder to one recipient with the last assignment winning', () => {
    const ctx = enemyContext(true, 1, 1);
    const input = {
      ...ctx,
      opposingGovernmentId: 1,
      self: { ...ctx.self, combat: { ...ctx.self.combat, rescueCursor: 1 } },
    };
    // Enmity writes self; rescue then copies candidate (self's acquired target)
    // to candidate; random10 reminder finally overwrites it with self again.
    expect(plan(input).result.actorWrites).toEqual([
      { actorId: 'entity-4', targetEntityId: 'entity-4', alert: 'combat' },
    ]);
    expect(plan(input, [0, 0, 1, 0]).result.actorWrites).toEqual([
      { actorId: 'entity-4', targetEntityId: ctx.self.id, alert: 'combat' },
    ]);
  });
  it('emits weapons notice and finishes the peaceful lead without firing', () => {
    const ctx = enemyContext();
    // Slot0 is empty in live worlds. A wrap resets there, so a same-lead hail
    // and enmity cannot coincide under the current slot invariant; later
    // source notice assignment is nevertheless explicit in the policy.
    const result = plan({ ...ctx, self: { ...ctx.self, hailEligible: true } }).result;
    expect(result.notice?.code).toBe('npc-weapons-fire');
    expect(result.beamShots).toEqual([]);
    expect(result.combat.alert).toBe('combat');
  });
});

describe('NPC combat decisions', () => {
  it('draws departure before peaceful offset and all four offset operands in source order', () => {
    const { result, bounds } = plan(context(), [1, 1, 400, 100, 300, 50]);
    expect(bounds).toEqual([5000, 50, 500, 500, 500, 500]);
    expect(result.targetOffset).toEqual({ x: 300, y: 250 });
    // Preserve the delivered /zoom offset convention while moving its owner.
    expect(plan({ ...context(), cameraZoom: 2 }, [1, 1, 400, 100, 300, 50]).result.targetOffset).toEqual({
      x: 150,
      y: 125,
    });
    expect(result.combat.scanCursor).toBe(1);
  });
  it.each([0, 3, 4])('uses strict cursor > allocation cursor, including one-past-end (%i)', cursor => {
    const ctx = context();
    const { result } = plan({
      ...ctx,
      localStanding: -1,
      self: { ...ctx.self, combat: { ...ctx.self.combat, scanCursor: cursor } },
    });
    expect(result.combat.scanCursor).toBe(cursor === 4 ? 1 : cursor + 1);
    expect(result.targetEntityId).toBe(cursor === 4 ? ctx.player.id : ctx.planetEntityId);
  });
  it.each([false, true])('uses strict source-stage prestige edges in both leads (combat=%s)', fighting => {
    const ctx = wrap(context(fighting));
    [1, 2, 4].forEach(zoom => {
      [1000, 999.99].forEach(distance => {
        const input = {
          ...ctx,
          cameraZoom: zoom,
          localStanding: -1,
          self: {
            ...ctx.self,
            targetEntityId: ctx.planetEntityId,
            position: { x: ctx.player.position.x + distance, y: ctx.player.position.y },
          },
        };
        const { result } = plan(input);
        expect(result.targetEntityId).toBe(distance < 1000 ? ctx.player.id : ctx.planetEntityId);
      });
    });
  });
  it('does not acquire for nonlocal government, nonnegative standing or a cloaked player', () => {
    const ctx = wrap(context());
    [
      { ...ctx, localStanding: 0 },
      { ...ctx, localStanding: -1, localGovernmentId: 2 },
      { ...ctx, localStanding: -1, player: { ...ctx.player, cloaked: true } },
    ].forEach(input => expect(plan(input).result.targetEntityId).toBe(ctx.planetEntityId));
  });
  it('peaceful pirates acquire without a range gate, but combat pirates have no special acquisition', () => {
    [false, true].forEach(fighting => {
      const ctx = wrap(context(fighting));
      const self = {
        ...ctx.self,
        governmentId: 15,
        position: { x: 20000, y: 20000 },
        targetEntityId: ctx.planetEntityId,
      };
      expect(plan({ ...ctx, self }).result.targetEntityId).toBe(fighting ? ctx.planetEntityId : ctx.player.id);
      expect(plan({ ...ctx, self, player: { ...ctx.player, cloaked: true } }).result.targetEntityId).toBe(
        ctx.planetEntityId
      );
    });
  });
  it.each([500, 499.99])('latches hail before the wrap and uses strict 500/zoom axes (%s)', distance => {
    const ctx = wrap(context());
    const input = {
      ...ctx,
      cameraZoom: 2,
      self: { ...ctx.self, hailEligible: true, position: { x: ctx.player.position.x + distance, y: 10 } },
    };
    const { result } = plan(input);
    expect(result.combat.hail).toBe(distance < 500 ? 'delivered' : 'pending');
    expect(result.notice?.message ?? null).toBe(distance < 500 ? 'The Probe is hailing you...' : null);
    const repeat = plan({
      ...input,
      self: { ...input.self, combat: { ...result.combat, hail: 'delivered', scanCursor: 4 } },
    });
    expect(repeat.result.notice).toBeNull();
  });
  it('cloaked player release completes fallback and reminder draws without aborting', () => {
    const ctx = context(true);
    const { result, bounds } = plan({ ...ctx, player: { ...ctx.player, cloaked: true } }, [0, 0, 1, 1]);
    expect(bounds).toEqual([50, 100, 2, 2, 10, 20]);
    expect(result.targetEntityId).toBe(ctx.planetEntityId);
    expect(result.combat.alert).toBe('peaceful');
  });
  it.each([
    [0, 1, false],
    [600, 1, false],
    [1, 0, false],
    [1, 450, false],
    [0.01, 449.99, true],
  ])('rescues only strict screen interior (%s,%s), including a planet-target copy', (x, y, accepted) => {
    const ctx = context(true);
    const ally = {
      id: 'entity-4',
      kind: 'npc-ship' as const,
      governmentId: 1,
      position: sourceStageToWorld({ x: Number(x), y: Number(y) }, ctx.player.position, 2),
      targetEntityId: ctx.player.id,
      alert: 'peaceful' as const,
    };
    const { result } = plan({
      ...ctx,
      cameraZoom: 2,
      slots: [ally, null, null],
      self: { ...ctx.self, targetEntityId: ctx.planetEntityId },
    });
    expect(result.actorWrites).toEqual(
      accepted ? [{ actorId: ally.id, targetEntityId: ctx.planetEntityId, alert: 'combat' }] : []
    );
    expect(result.combat.rescueCursor).toBe(1);
  });
  it('restricts rescue governments, ignores self and wraps after increment', () => {
    const ctx = context(true);
    const result = plan({ ...ctx, self: { ...ctx.self, combat: { ...ctx.self.combat, rescueCursor: 3 } } }).result;
    expect(result.combat.rescueCursor).toBe(0);
    expect(result.actorWrites).toEqual([]);
    expect(plan({ ...ctx, localGovernmentId: 9, opposingGovernmentId: null }).result.combat.rescueCursor).toBe(0);
  });
  it.each([
    [49.99, 0, false],
    [50, 0, true],
    [50, 1, false],
  ])('enabled gate is inclusive 5%% (%s, disabled=%s)', (strength, disabled, enabled) => {
    const ctx = context(true);
    const { bounds, result } = plan({
      ...ctx,
      self: {
        ...ctx.self,
        strengthPercent: Number(strength) / 10,
        condition: { hull: Number(strength), shields: 0 },
        engineDisabledFrames: Number(disabled),
      },
    });
    expect(bounds).toEqual(enabled ? [50, 100, 10, 20, 200] : []);
    expect(result.beamShots.length).toBe(enabled ? 1 : 0);
  });
  it('combat offsets precede reset, reminders, unconditional fleet draw and primary departure draw', () => {
    const { bounds, result } = plan(context(true), [1, 700, 100, 600, 50, 1, 1, 1, 1]);
    expect(bounds).toEqual([50, 800, 800, 800, 800, 100, 10, 20, 200]);
    // random(100) resets both offsets; the ready volley then writes the size
    // factor (4) into the reused strafe x variable (11050:166–169).
    expect(result.targetOffset).toEqual({ x: 4, y: 0 });
    expect(result.beamShots).toEqual([{ weaponDefinitionId: 1, targetEntityId: 'entity-1' }]);
  });
  it.each([300, 299.99])('primary range uses captured coordinates and strict 300/zoom edge (%s)', distance => {
    const ctx = context(true);
    const { result, bounds } = plan({
      ...ctx,
      cameraZoom: 2,
      self: { ...ctx.self, position: { x: 10 + distance, y: 10 }, targetOffset: { x: 100000, y: 100000 } },
    });
    expect(bounds).toEqual(distance < 300 ? [50, 100, 10, 20, 200] : [50, 100, 10, 20]);
    expect(result.beamShots.length).toBe(distance < 300 ? 1 : 0);
  });
  it.each([null, -1, 0, 1, 2])('decrements positive timers before the ready test (%s)', timer => {
    const ctx = context(true);
    const { result, bounds } = plan({
      ...ctx,
      self: { ...ctx.self, combat: { ...ctx.self.combat, primaryWeaponTimer: timer, secondaryWeaponTimer: 3 } },
    });
    expect(result.combat.primaryWeaponTimer).toBe(timer === 2 ? 1 : 16);
    expect(result.combat.secondaryWeaponTimer).toBe(2);
    expect(bounds).toEqual(timer === 2 ? [50, 100, 10, 20] : [50, 100, 10, 20, 200]);
  });
  it.each([1, 4, 5, 6, 8])('uses original primary field and cooldown factor with size>=6 as 1 (%s)', size => {
    const ctx = context(true);
    const { result } = plan({ ...ctx, self: { ...ctx.self, sizeClass: size } });
    expect(result.combat.primaryWeaponTimer).toBe(8 * (6 - (size >= 6 ? 1 : size)));
    // 11050:166–169 reuse the strafe variable x for this factor; y is kept.
    expect(result.targetOffset).toEqual({ x: size >= 6 ? 1 : size, y: 0 });
  });
  it('a ready volley overwrites only the strafe x offset with the size factor, armed or unarmed', () => {
    const ctx = context(true);
    const offset = { x: 70, y: -40 };
    const armed = plan({ ...ctx, self: { ...ctx.self, targetOffset: offset } });
    expect(armed.result.targetOffset).toEqual({ x: 4, y: -40 });
    const unarmed = plan({ ...ctx, self: { ...ctx.self, targetOffset: offset, weaponDefinitionIds: [null] } });
    expect(unarmed.result.targetOffset).toEqual({ x: 4, y: -40 });
  });
  it('retains fallback station draw using entry count, then overwrites target; missing coordinates cannot fire', () => {
    const ctx = context(true);
    const { bounds, result } = plan({ ...ctx, self: { ...ctx.self, targetEntityId: null } }, [0, 0, 1, 1]);
    expect(bounds).toEqual([50, 100, 2, 2, 10, 20]);
    expect(result.targetEntityId).toBe(ctx.planetEntityId);
    expect(result.beamShots).toEqual([]);
  });
  it('planet fallback still fires using already captured planet coordinates', () => {
    const ctx = context(true);
    const { bounds, result } = plan({
      ...ctx,
      planetPosition: point,
      self: { ...ctx.self, targetEntityId: ctx.planetEntityId },
    });
    expect(bounds).toEqual([50, 100, 2, 10, 20, 200]);
    expect(result.beamShots[0]?.targetEntityId).toBe(ctx.planetEntityId);
  });
  it('reminds actor targets, merging an earlier rescue write without duplicates', () => {
    const ctx = context(true);
    const ally = {
      id: 'entity-4',
      kind: 'npc-ship' as const,
      governmentId: 1,
      position: point,
      targetEntityId: ctx.planetEntityId,
      alert: 'peaceful' as const,
    };
    const { result } = plan(
      { ...ctx, slots: [ally, null, null], self: { ...ctx.self, targetEntityId: ally.id } },
      [0, 0, 1]
    );
    expect(result.actorWrites).toEqual([{ actorId: ally.id, targetEntityId: ctx.self.id, alert: 'combat' }]);
  });
  it('unarmed ships draw departure without station random(13); primary projectiles retain scatter and strafing', () => {
    const ctx = context(true);
    expect(plan({ ...ctx, self: { ...ctx.self, weaponDefinitionIds: [null] } }).bounds).toEqual([50, 100, 10, 20, 200]);
    const { bounds, result } = plan({ ...ctx, self: { ...ctx.self, weaponDefinitionIds: [6] } });
    expect(bounds).toEqual([50, 100, 10, 20, 200, 20, 20]);
    expect(result.combat.strafing).toBe(true);
    // An absent secondary still installs its inert timer and writes x
    // AFTER the primary torpedo zeroed both offsets (11050:204–211).
    expect(result.targetOffset).toEqual({ x: 4, y: 0 });
    expect(result.beamShots).toEqual([]);
    expect(result.combat.secondaryWeaponTimer).toBe('inert');
  });
  it('actor stream adapter consumes precisely the planned bounds', () => {
    const ctx = context(true);
    const { bounds } = plan(ctx);
    const state = bounds.reduce((previous, bound) => nextRandomInteger(previous, bound).state, ctx.self.randomState);
    // This seed takes no optional strafe branch.
    expect(decideNpcCombat(ctx).randomState).toBe(state);
  });
  it('unarmed primary installs inert after exactly one departure draw, then never becomes ready again', () => {
    const ctx = context(true);
    const unarmed = { ...ctx, self: { ...ctx.self, weaponDefinitionIds: [null] } };
    const first = plan(unarmed);
    expect(first.bounds).toEqual([50, 100, 10, 20, 200]);
    expect(first.result.combat.primaryWeaponTimer).toBe('inert');
    Array.from({ length: 4 }).reduce<typeof first.result.combat>(combat => {
      const next = plan({ ...unarmed, self: { ...unarmed.self, combat } });
      expect(next.bounds).toEqual([50, 100, 10, 20]);
      expect(next.result.combat.primaryWeaponTimer).toBe('inert');
      expect(next.result.beamShots).toEqual([]);
      return next.result.combat;
    }, first.result.combat);
  });
});

describe('NPC movement and retaliation', () => {
  const movement = freezeNpcMovementState({
    position: point,
    rotationDegrees: 0,
    motion: { speedPerFrame: 0, desiredSpeedPerFrame: 0 },
    targetOffset: point,
  });
  const vessel = { maximumSpeedPerFrame: 50, turnDegreesPerFrame: 10 };
  const target = (x: number, y: number) => ({ id: 'entity-1', kind: 'player-ship' as const, position: { x, y } });
  it('peaceful navigation consumes no draws after offsets move into decisions', () => {
    expect(updateNpcMovement(movement, vessel, target(100, 100), 1, 123, 'peaceful').randomState).toBe(123);
  });
  it('combat accelerates five then decelerates two; near target uses one; strafing floors desired speed at twenty', () => {
    const ordinary = updateNpcMovement(movement, vessel, target(250, 250), 1, 123, 'combat');
    expect(ordinary.movement.motion).toEqual({ speedPerFrame: 5, desiredSpeedPerFrame: 10 });
    expect(updateNpcMovement(movement, vessel, target(100, 100), 1, 123, 'combat').movement.motion).toEqual({
      speedPerFrame: 3,
      desiredSpeedPerFrame: 1,
    });
    expect(
      updateNpcMovement(movement, vessel, target(100, 100), 1, 123, 'combat', {
        ...createNpcCombatState(),
        strafing: true,
      }).movement.motion.desiredSpeedPerFrame
    ).toBe(20);
  });
  it.each([
    [3000, 4000, false],
    [4000, 3000, false],
    [3000.01, 3000.01, true],
  ])('distant aim draws exactly two random(10) only with both axes strictly distant (%s,%s)', (x, y, scatter) => {
    const result = updateNpcMovement(movement, vessel, target(Number(x), Number(y)), 2, 123, 'combat');
    expect(result.randomState).toBe(scatter ? nextRandomInteger(nextRandomInteger(123, 10).state, 10).state : 123);
  });
  it('sub-five-percent combat rotates without moving or drawing', () => {
    const result = updateNpcMovement(movement, { ...vessel, strengthPercent: 4.99 }, target(10, 10), 1, 123, 'combat');
    expect(result.movement.position).toEqual(point);
    expect(result.movement.rotationDegrees).toBe(1);
    expect(result.randomState).toBe(123);
  });
  it('retaliates for every npc identity, including generated defenders', () => {
    const ctx = context();
    expect(respondToPlayerShot({ actor: ctx.self, playerEntityId: ctx.player.id, weaponDefinitionId: 1 })).toEqual({
      targetEntityId: ctx.player.id,
      alert: 'combat',
    });
    expect(rules.respondToPlayerShot).toBe(respondToPlayerShot);
  });
  it('accepts an apology by turning to the planet, then calms on its next decision', () => {
    const ctx = context(true);
    const request = { actor: ctx.self, playerEntityId: ctx.player.id, planetEntityId: ctx.planetEntityId };
    // Symbol-3-33268.as:27–28 writes only the target; alert stays at combat.
    expect(respondToStandDownRequest(request)).toEqual({ targetEntityId: ctx.planetEntityId, alert: 'combat' });
    expect(rules.respondToStandDownRequest).toBe(respondToStandDownRequest);
    // The combat lead's planet branch then returns it to peaceful.
    const next = plan({ ...ctx, self: { ...ctx.self, targetEntityId: ctx.planetEntityId } }).result;
    expect(next).toMatchObject({ targetEntityId: ctx.planetEntityId, combat: { alert: 'peaceful' } });
  });
  it('refuses an apology from a player it blames for a hit', () => {
    const ctx = context(true);
    const self = { ...ctx.self, combat: { ...ctx.self.combat, blameDeath: true } };
    expect(
      respondToStandDownRequest({ actor: self, playerEntityId: ctx.player.id, planetEntityId: ctx.planetEntityId })
    ).toBeNull();
  });
});

describe('BM1 NPC combat integration', () => {
  // This fixture owns incoming PRIMARY beam overflow. Decline station policy
  // here; their new beams/secondaries have dedicated unmodified-policy tests.
  const beamGame = createGameModule(pack, {
    ...rules,
    decideNpcCombat: ctx => (ctx.self.kind === 'station' ? null : decideNpcCombat(ctx)),
  });
  function start() {
    const store = createAppStore(beamGame);
    store.getState().startGame('earth-officer');
    const snapshot = store.getState().captureSaveSnapshot();
    const player = selectPlayerEntity(snapshot.world);
    const ship = snapshot.world.entities.find(actor => actor.kind === 'npc-ship' && actor.encounter)!;
    // Acceptance-only: retain one real local encounter, with its witnessed
    // identity/stream; put it inside acquisition and outside primary range.
    const world = parseWorldState({
      ...snapshot.world,
      lifecycle: {
        ...snapshot.world.lifecycle,
        systemStanding: snapshot.world.lifecycle.systemStanding.map(row =>
          row.systemId === 1 ? { ...row, value: -1 } : row
        ),
      },
      specialActorSlots: snapshot.world.specialActorSlots.map(id =>
        id === ship.id || snapshot.world.entities.some(actor => actor.id === id && actor.kind === 'station') ? id : null
      ),
      entities: snapshot.world.entities
        .filter(actor => actor.kind !== 'npc-ship' || actor.id === ship.id)
        .map(actor => {
          if (actor.id === ship.id && actor.kind === 'npc-ship')
            return {
              ...actor,
              definitionId: 33,
              governmentId: 1,
              condition: { hull: 400, shields: 600 },
              location: {
                ...actor.location,
                position: { x: player.location.position.x + 400, y: player.location.position.y + 400 },
              },
              // Isolate primary overflow: the newly delivered secondary would
              // otherwise hit before the ship closes to its beam's range.
              combat: {
                ...actor.combat,
                secondaryWeaponTimer: 'inert',
                scanCursor: snapshot.world.specialActorSlots.length + 1,
              },
            };
          if (actor.kind === 'player-ship')
            return { ...actor, condition: { ...actor.condition, shields: 5, hull: 10 } };
          return actor;
        }),
    });
    store.getState().restoreSaveSnapshot({ ...snapshot, world });
    return { store, shipId: ship.id };
  }
  it('acquires, closes, beams through shields into hull, and ends the world exactly once', () => {
    const { store, shipId } = start();
    const original = store.getState().world!;
    store.getState().advanceWorld(idle);
    const acquired = store.getState().world!;
    const npc = acquired.entities.find(actor => actor.id === shipId)!;
    expect(npc.kind === 'npc-ship' && npc.navigation.targetEntityId).toBe(acquired.playerEntityId);
    const seen: WorldState[] = [];
    // Sequential ticks are necessary to exercise steering, cooldown and death.
    for (let tick = 0; tick < 150 && store.getState().world!.status === 'active'; tick += 1) {
      store.getState().advanceWorld(idle);
      if (store.getState().world!.npcBeamEvents.some(event => event.emitterEntityId === shipId))
        seen.push(store.getState().world!);
    }
    // Symbol2:52-56 recharge (0.05/frame at the default Shields allocation)
    // runs before incoming fire on every tick up to and including the hit,
    // so the 12-point overflow beam leaves hull 3 plus the banked recharge.
    const rechargeTicks = seen[0]!.tick - original.tick;
    expect(selectPlayerEntity(seen[0]!).condition.shields).toBe(0);
    expect(selectPlayerEntity(seen[0]!).condition.hull).toBeCloseTo(3 + 0.05 * rechargeTicks, 10);
    expect(seen[0]!.entities.find(actor => actor.id === shipId)!.location.position.y).toBeLessThan(
      original.entities.find(actor => actor.id === shipId)!.location.position.y
    );
    expect(store.getState().world!.status).toBe('player-destroyed');
    expect(seen.filter(world => world.status === 'player-destroyed')).toHaveLength(1);
    const terminal = store.getState().world;
    store.getState().advanceWorld(idle);
    expect(store.getState().world).toBe(terminal);
  });
  it('save/reload mid-combat preserves targets, cursors, timers, strafing and actor streams', () => {
    const { store, shipId } = start();
    const fired = Array.from({ length: 150 }).some(() => {
      store.getState().advanceWorld(idle);
      // Stations may fire first. Wait for the ship's shot.
      return store.getState().world!.npcBeamEvents.some(event => event.emitterEntityId === shipId);
    });
    expect(fired).toBe(true);
    expect(store.getState().world!.status).toBe('active');
    expect(
      store
        .getState()
        .world!.entities.some(
          actor =>
            actor.kind === 'npc-ship' &&
            typeof actor.combat.primaryWeaponTimer === 'number' &&
            actor.combat.primaryWeaponTimer > 0
        )
    ).toBe(true);
    const snapshot = JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot()));
    const restored = createAppStore(beamGame);
    restored.getState().restoreSaveSnapshot(snapshot);
    Array.from({ length: 25 }).forEach(() => {
      store.getState().advanceWorld(idle);
      restored.getState().advanceWorld(idle);
      expect(restored.getState().world).toEqual(store.getState().world);
    });
  });
  it('NPC phase never changes world randomness', () => {
    const { store } = start();
    const world = store.getState().world!;
    const next = advanceNpcCombat(
      world,
      { rules, definitions: game.catalog, systems: game.definition.systems },
      new Set(world.entities.map(actor => actor.id))
    );
    expect(next.randomState).toBe(world.randomState);
    expect(next.entryActorSlotCount).toBe(world.entryActorSlotCount);
  });
  it('persists an unarmed primary inert timer and its exact stream through JSON save/reload', () => {
    const { store, shipId } = start();
    const snapshot = store.getState().captureSaveSnapshot();
    const player = selectPlayerEntity(snapshot.world);
    const vessel = game.catalog.getShipDefinition(9)!; // Source unarmed Kingston.
    const world = parseWorldState({
      ...snapshot.world,
      entities: snapshot.world.entities.map(actor =>
        actor.id === shipId && actor.kind === 'npc-ship'
          ? {
              ...actor,
              definitionId: vessel.id,
              condition: { hull: vessel.maximumHull, shields: vessel.maximumShields },
              location: {
                ...actor.location,
                position: { x: player.location.position.x + 100, y: player.location.position.y + 100 },
              },
              navigation: { ...actor.navigation, targetEntityId: player.id },
              combat: { ...actor.combat, alert: 'combat' },
            }
          : actor
      ),
    });
    store.getState().restoreSaveSnapshot({ ...snapshot, world });
    store.getState().advanceWorld(idle);
    const saved = JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot()));
    expect(saved.world.entities.find((actor: { id: string }) => actor.id === shipId).combat.primaryWeaponTimer).toBe(
      'inert'
    );
    const restored = createAppStore(beamGame);
    restored.getState().restoreSaveSnapshot(saved);
    Array.from({ length: 8 }).forEach(() => {
      store.getState().advanceWorld(idle);
      restored.getState().advanceWorld(idle);
      expect(restored.getState().world).toEqual(store.getState().world);
      expect(store.getState().world!.entities.find(actor => actor.id === shipId)).toMatchObject({
        combat: { primaryWeaponTimer: 'inert' },
      });
    });
  });
  it('the emission host provokes a generated station defender with the BM1 hook', () => {
    const { store, shipId } = start();
    const world = store.getState().world!;
    // Detached engine projection: replace visit identity with the generated
    // witness to prove this host path has no identity-specific fallback.
    const generated = parseWorldState({
      ...world,
      entities: world.entities.map(actor =>
        actor.id === shipId && actor.kind === 'npc-ship'
          ? {
              ...actor,
              encounter: null,
              generation: {
                policyId: 'bm1-station-lifecycle',
                governmentId: actor.governmentId,
                raceId: 2,
                name: 'ISS Probe',
              },
            }
          : actor
      ),
    });
    const previous = selectPlayerEntity(generated).armament;
    const next = applyPlayerShotResponse(
      generated,
      previous,
      {
        ...previous,
        shotSequence: previous.shotSequence + 1,
        lastAcceptedShot: {
          sequence: previous.shotSequence + 1,
          tick: generated.tick + 1,
          weaponDefinitionId: 1,
          targetEntityId: shipId,
        },
      },
      rules
    );
    const defender = next.entities.find(actor => actor.id === shipId)!;
    expect(defender.kind === 'npc-ship' && defender.combat.alert).toBe('combat');
    expect(defender.kind === 'npc-ship' && defender.navigation.targetEntityId).toBe(world.playerEntityId);
  });
});
