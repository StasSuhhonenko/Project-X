/** Independent engine probes: policy owns decisions/damage; the host owns atomic
 * validation, stable scheduling, stream isolation and terminal publication. */
import { describe, expect, it, vi } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule, type GameModule } from '../../src/content/game-module';
import { nextRandomUnit } from '../../src/random/seeded-random';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import type { GameRules } from '../../src/simulation/contracts/game-rules';
import type { NpcDecision, NpcDecisionContext } from '../../src/simulation/contracts/npc-decision-rules';
import { advanceWorld } from '../../src/simulation/features/advance-world';
import { advanceNpcCombat, applyPlayerShotResponse } from '../../src/simulation/features/npc-combat';
import { createNpcCombatState } from '../../src/simulation/model/npc-state';
import {
  parseWorldState,
  selectPlayerEntity,
  selectWorldTarget,
  type NpcShipEntity,
  type WorldState,
} from '../../src/simulation/model/world-state';

function unchanged(context: NpcDecisionContext): NpcDecision {
  return {
    combat: context.self.combat,
    targetEntityId: context.self.targetEntityId,
    targetOffset: context.self.targetOffset,
    randomState: context.self.randomState,
    actorWrites: [],
    projectileShots: [],
    departure: null,
    beamShots: [],
    notice: null,
  };
}

function setup(overrides: Partial<GameRules> = {}) {
  const game = createGameModule(demo, {
    ...rules,
    respondToPlayerShot: undefined,
    createVisitEncounter: context => ({
      randomState: context.randomState,
      ships: [0, 1].map(index => ({
        definitionId: 1,
        governmentId: index + 1,
        name: `Probe ${index}`,
        position: { x: context.playerPosition.x + index + 1, y: context.playerPosition.y },
        initialTarget: { kind: 'planet' },
      })),
    }),
    ...overrides,
    decideNpcCombat: overrides.decideNpcCombat
      ? context => (context.self.kind === 'station' ? null : overrides.decideNpcCombat!(context))
      : undefined,
  });
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  return { game, store, world: store.getState().world! };
}
const actors = (world: WorldState) =>
  world.entities.filter((actor): actor is NpcShipEntity => actor.kind === 'npc-ship');
const phase = (world: WorldState, game: GameModule, ids = new Set(world.entities.map(actor => actor.id))) =>
  advanceNpcCombat(world, { rules: game.rules, definitions: game.catalog, systems: game.definition.systems }, ids);
const step = (world: WorldState, game: GameModule, fire = false) =>
  advanceWorld({
    world,
    controls: { ...IDLE_PLAYER_CONTROLS, firePrimary: fire },
    zoomLevels: game.definition.gameplayZoomLevels,
    definitions: game.catalog,
    rules: game.rules,
    systems: game.definition.systems,
    lifecycle: game.definition.lifecycle,
    combatGeometry: game.definition.combatGeometry,
    progression: game.definition.progression,
  });

describe('NPC combat state boundary', () => {
  it('settles a harmless hit through the injected lifecycle policy without invoking damage or retaliation', () => {
    const damage = vi.fn(() => {
      throw Error('A flag cannot request damage.');
    });
    const response = vi.fn(() => {
      throw Error('A flag cannot provoke retaliation.');
    });
    const attribution = vi.fn((context: Parameters<NonNullable<GameRules['resolveLifecycleHit']>>[0]) => ({
      playerAttributed: context.actor.targetsPlayer,
      blameDeath: true,
      randomState: context.randomState + 1,
      stationMembershipUpdates: [],
      standingUpdates: [],
      strengthUpdates: [],
      communication: null,
      spawns: [],
      notice: null,
    }));
    const { world, game } = setup({
      decideNpcCombat: unchanged,
      resolvePrimaryHit: damage,
      respondToPlayerShot: response,
      resolveLifecycleHit: attribution,
    });
    const id = actors(world)[0]!.id;
    const pending = parseWorldState({
      ...world,
      entities: world.entities.map(entity =>
        entity.id === id && entity.kind === 'npc-ship'
          ? {
              ...entity,
              combat: { ...entity.combat, alert: 'combat' },
              specialStatus: { ...entity.specialStatus, hitFlag: 4, engineDisabledFrames: 3 },
            }
          : entity
      ),
    });
    const next = phase(pending, game, new Set([id]));
    expect(attribution).toHaveBeenCalledTimes(1);
    expect(damage).not.toHaveBeenCalled();
    expect(response).not.toHaveBeenCalled();
    expect(actors(next)[0]!.condition).toEqual(actors(pending)[0]!.condition);
    expect(actors(next)[0]!.specialStatus).toEqual({ hitFlag: 0, engineDisabledFrames: 2 });
    expect(actors(next)[0]!.combat.blameDeath).toBe(true);
    expect(next.randomState).toBe(pending.randomState + 1);
    expect(phase(next, game, new Set([id])).randomState).toBe(next.randomState);
  });

  it('keeps the read-only player selection constant through sequential removal', () => {
    const observed: NpcDecisionContext[] = [];
    const { world, game } = setup({
      decideNpcCombat: context => {
        observed.push(context);
        if (observed.length === 1)
          return {
            ...unchanged(context),
            departure: { code: 'probe-departed', message: 'Probe departed.', durationTicks: 0 },
          };
        return unchanged(context);
      },
    });
    const selected = selectWorldTarget(world, actors(world)[0]!.id);
    const after = phase(selected, game);
    expect(after.selectedTargetEntityId).toBeNull();
    expect(observed.length).toBeGreaterThan(1);
    expect(observed.every(context => context.player.selectedTargetEntityId === selected.selectedTargetEntityId)).toBe(
      true
    );
    expect(Object.isFrozen(observed[0]!.player)).toBe(true);
  });
  it.each(['primaryWeaponTimer', 'secondaryWeaponTimer'] as const)(
    'restores and preserves the generic inert %s',
    channel => {
      const { store } = setup();
      const saved = store.getState().captureSaveSnapshot();
      store.getState().restoreSaveSnapshot({
        ...saved,
        world: {
          ...saved.world,
          entities: saved.world.entities.map(actor =>
            actor.kind === 'npc-ship' ? { ...actor, combat: { ...actor.combat, [channel]: 'inert' } } : actor
          ),
        },
      });
      store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
      expect(actors(store.getState().world!).every(actor => actor.combat[channel] === 'inert')).toBe(true);
    }
  );
  it.each([undefined, -1, 0.5, 100001])('rejects invalid saved entry slot counts: %s', entryActorSlotCount => {
    const { store } = setup();
    const before = store.getState().world;
    const snapshot = store.getState().captureSaveSnapshot();
    expect(() =>
      store.getState().restoreSaveSnapshot({ ...snapshot, world: { ...snapshot.world, entryActorSlotCount } })
    ).toThrow();
    expect(store.getState().world).toBe(before);
  });
  it('passes frozen planet coordinates, one captured entry count and persistent strafing to policies', () => {
    const observed: NpcDecisionContext[] = [];
    const { world, game } = setup({
      decideNpcCombat: context => {
        observed.push(context);
        return { ...unchanged(context), combat: { ...context.self.combat, strafing: true } };
      },
    });
    const next = phase(world, game);
    expect(observed).toHaveLength(2);
    observed.forEach(context => {
      expect(context.planetPosition).toEqual(
        world.entities.find(entity => entity.kind === 'planet')!.location.position
      );
      expect(Object.isFrozen(context.planetPosition)).toBe(true);
      expect(context.entryActorSlotCount).toBe(world.entryActorSlotCount);
      expect(context.slotCount).toBe(world.specialActorSlots.length);
    });
    expect(actors(next).every(actor => actor.combat.strafing)).toBe(true);
  });
  it('constructs one frozen fresh default for all ships', () => {
    const { world } = setup();
    actors(world).forEach(actor => expect(actor.combat).toEqual(createNpcCombatState()));
    expect(Object.isFrozen(createNpcCombatState())).toBe(true);
  });

  it.each([
    undefined,
    { alert: 'angry' },
    { scanCursor: -1 },
    { scanCursor: 0.5 },
    { rescueCursor: -1 },
    { primaryWeaponTimer: NaN },
    { primaryWeaponTimer: 0.5 },
    { primaryWeaponTimer: 'invalid' },
    { secondaryWeaponTimer: 'invalid' },
    { secondaryWeaponTimer: Infinity },
    { hail: 'maybe' },
    { strafing: undefined },
    { strafing: 1 },
    { unknown: true },
  ])('rejects invalid restored combat history atomically: %j', change => {
    const { store } = setup();
    const before = store.getState();
    const saved = before.captureSaveSnapshot();
    const invalid = {
      ...saved,
      world: {
        ...saved.world,
        entities: saved.world.entities.map(actor =>
          actor.kind === 'npc-ship'
            ? { ...actor, combat: change === undefined ? undefined : { ...actor.combat, ...change } }
            : actor
        ),
      },
    };
    const publish = vi.fn();
    store.subscribe(publish);
    expect(() => store.getState().restoreSaveSnapshot(invalid)).toThrow();
    expect(store.getState()).toBe(before);
    expect(publish).not.toHaveBeenCalled();
  });

  it('accepts negative integer timers, null unset timers and cursors beyond a shortened slot table', () => {
    const { world } = setup();
    const restored = parseWorldState({
      ...world,
      entities: world.entities.map(actor =>
        actor.kind === 'npc-ship'
          ? {
              ...actor,
              combat: {
                ...actor.combat,
                primaryWeaponTimer: -2,
                secondaryWeaponTimer: null,
                scanCursor: world.specialActorSlots.length + 4,
                rescueCursor: 100,
              },
            }
          : actor
      ),
    });
    expect(actors(restored)[0]!.combat.primaryWeaponTimer).toBe(-2);
  });
});

describe('sequential NPC phase', () => {
  it('expires old beam history before the next validated player/repair commit', () => {
    const { world, game } = setup({
      decideNpcCombat: context => ({
        ...unchanged(context),
        beamShots: [{ weaponDefinitionId: 101, targetEntityId: context.player.id }],
      }),
    });
    const first = step(world, game);
    expect(first.status).toBe('active');
    expect(first.npcBeamEvents.length).toBeGreaterThan(0);
    const second = step(first, game);
    expect(second.tick).toBe(first.tick + 1);
    expect(second.npcBeamEvents.every(event => event.tick === second.tick)).toBe(true);
  });
  it('uses slot order with holes, then unslotted entity order, and exposes earlier writes immediately', () => {
    const calls: string[] = [];
    const { world, game } = setup({
      decideNpcCombat: context => {
        calls.push(context.self.id);
        if (calls.length === 1)
          return {
            ...unchanged(context),
            actorWrites: [{ actorId: actors(world)[0]!.id, targetEntityId: context.player.id, alert: 'combat' }],
          };
        expect(context.self.combat.alert).toBe('combat');
        expect(context.self.targetEntityId).toBe(context.player.id);
        expect(context.slots.find(slot => slot?.id === context.self.id)?.alert).toBe('combat');
        return unchanged(context);
      },
    });
    const [first, second] = actors(world);
    const reordered = parseWorldState({ ...world, specialActorSlots: [null, second!.id, null, first!.id] });
    phase(reordered, game);
    expect(calls).toEqual([second!.id, first!.id]);
    calls.length = 0;
    // The first entity now follows the slotted second actor as an unslotted ship.
    const unslotted = parseWorldState({ ...world, specialActorSlots: [null, second!.id] });
    // An unslotted actor cannot receive other-actor writes: tested below. Use a
    // passive policy to isolate the scheduling fallback here.
    const order: string[] = [];
    phase(unslotted, {
      ...game,
      rules: {
        ...game.rules,
        decideNpcCombat: context => {
          order.push(context.self.id);
          return unchanged(context);
        },
      },
    });
    expect(order).toEqual([second!.id, first!.id]);
  });

  it('freezes every focused input and weapon definition without mutable aliases', () => {
    const { world, game } = setup({
      decideNpcCombat: context => {
        [
          context,
          context.self,
          context.self.combat,
          context.self.position,
          context.self.condition,
          context.self.targetOffset,
          context.self.weaponDefinitionIds,
          context.player,
          context.player.condition,
          context.player.position,
          context.slots,
          ...context.slots.filter(slot => slot !== null),
          ...context.slots.flatMap(slot => (slot ? [slot.position] : [])),
          context.getWeaponDefinition(101),
        ].forEach(value => expect(Object.isFrozen(value)).toBe(true));
        expect(context.getWeaponDefinition(999)).toBeUndefined();
        return unchanged(context);
      },
    });
    phase(world, game);
  });

  it.each([
    'missing-actor',
    'self-write',
    'unslotted-write',
    'duplicate-write',
    'missing-target',
    'missing-weapon',
    'unknown-beam-field',
    'invalid-state',
    'invalid-stream',
  ])('rejects a complete invalid decision without publishing any earlier actor or beam: %s', mode => {
    let count = 0;
    const { store, world, game } = setup({
      decideNpcCombat: context => {
        count += 1;
        const valid: NpcDecision = {
          ...unchanged(context),
          randomState: nextRandomUnit(context.self.randomState).state,
          combat: { ...context.self.combat, scanCursor: 5 },
          beamShots: [{ weaponDefinitionId: 101, targetEntityId: context.player.id }],
        };
        if (count === 1) return valid;
        const other = actors(world)[0]!.id;
        const write = { actorId: other, targetEntityId: context.player.id, alert: 'combat' as const };
        if (mode === 'missing-actor') return { ...valid, actorWrites: [{ ...write, actorId: 'entity-999' }] };
        if (mode === 'self-write') return { ...valid, actorWrites: [{ ...write, actorId: context.self.id }] };
        if (mode === 'unslotted-write') return { ...valid, actorWrites: [write] };
        if (mode === 'duplicate-write') return { ...valid, actorWrites: [write, write] };
        if (mode === 'missing-target') return { ...valid, targetEntityId: 'entity-999' };
        if (mode === 'unknown-beam-field') return { ...valid, beamShots: [{ ...valid.beamShots[0]!, power: 6 }] };
        if (mode === 'missing-weapon')
          return { ...valid, beamShots: [{ ...valid.beamShots[0]!, weaponDefinitionId: 999 }] };
        if (mode === 'invalid-stream') return { ...valid, randomState: -1 };
        return { ...valid, combat: { ...valid.combat, scanCursor: -1 } };
      },
    });
    let input = world;
    if (mode === 'unslotted-write')
      input = parseWorldState({ ...world, specialActorSlots: [null, actors(world)[1]!.id] });
    // For unslotted-write the slotted actor must run after an earlier successful
    // decision, so put the unslotted victim first through a separate valid call.
    if (mode === 'unslotted-write') count = 1;
    const before = JSON.stringify(input);
    expect(() => phase(input, game)).toThrow();
    expect(JSON.stringify(input)).toBe(before);
    expect(store.getState().world).toBe(world);
  });

  it('passes updated alert and decision stream into movement without advancing the world stream', () => {
    const movement = vi.fn<GameRules['updateNpcMovement']>((npc, _vessel, _target, _zoom, stream, alert) => {
      expect(alert).toBe('combat');
      return { movement: npc, randomState: nextRandomUnit(stream).state };
    });
    const { world, game } = setup({
      updateNpcMovement: movement,
      decideNpcCombat: context => ({
        ...unchanged(context),
        combat: { ...context.self.combat, alert: 'combat' },
        randomState: nextRandomUnit(context.self.randomState).state,
      }),
    });
    const next = phase(world, game);
    expect(movement.mock.calls.map(call => call[4])).toEqual(
      actors(world).map(actor => nextRandomUnit(actor.randomState).state)
    );
    expect(actors(next).map(actor => actor.randomState)).toEqual(
      actors(world).map(actor => nextRandomUnit(nextRandomUnit(actor.randomState).state).state)
    );
    expect(next.randomState).toBe(world.randomState);
    const alone = parseWorldState({
      ...world,
      entities: world.entities.filter(actor => actor.id !== actors(world)[0]!.id),
      specialActorSlots: world.specialActorSlots.map(id => (id === actors(world)[0]!.id ? null : id)),
    });
    expect(actors(phase(alone, game))[0]!.randomState).toBe(actors(next)[1]!.randomState);
  });

  it('ignores newly spawned IDs for decisions and movement and skips removed actors', () => {
    const decision = vi.fn(unchanged),
      movement = vi.fn(rules.updateNpcMovement);
    const { world, game } = setup({ decideNpcCombat: decision, updateNpcMovement: movement });
    const [first, second] = actors(world);
    phase(world, game, new Set([first!.id, 'entity-999']));
    expect(decision.mock.calls.map(([context]) => context.self.id)).toEqual([first!.id]);
    expect(movement).toHaveBeenCalledTimes(1);
    const next = phase(world, game, new Set());
    expect(actors(next)[1]).toBe(second);
  });

  it('reads post-player movement before any NPC movement and retains the engine gate until phase end', () => {
    const movement = vi.fn(rules.updateNpcMovement);
    const { world, game } = setup({
      updateNpcMovement: movement,
      decideNpcCombat: context => {
        expect(context.player.position.y).toBe(-0.5);
        expect(context.self.engineDisabledFrames).toBe(1);
        expect(context.self.position.y).toBe(0);
        return unchanged(context);
      },
    });
    const disabled = parseWorldState({
      ...world,
      entities: world.entities.map(actor =>
        actor.kind === 'npc-ship'
          ? {
              ...actor,
              specialStatus: { ...actor.specialStatus, engineDisabledFrames: 1 },
            }
          : actor
      ),
    });
    const next = advanceWorld({
      world: disabled,
      controls: { ...IDLE_PLAYER_CONTROLS, accelerate: true },
      zoomLevels: game.definition.gameplayZoomLevels,
      definitions: game.catalog,
      rules: game.rules,
      systems: game.definition.systems,
    });
    expect(movement).not.toHaveBeenCalled();
    expect(actors(next).every(actor => actor.specialStatus.engineDisabledFrames === 0)).toBe(true);
  });
});

describe('incoming beams and terminal order', () => {
  /** Independent damage policy pins the engine's use of the existing hit seam;
   * the engine must not implement its own second overflow formula. */
  const overflow: GameRules['resolvePrimaryHit'] = ({ attacker, weapon, target }) => ({
    shields: Math.max(0, target.condition.shields - weapon.baseDamage * attacker.sizeClass),
    hull: Math.max(
      0,
      target.condition.hull - Math.max(0, weapon.baseDamage * attacker.sizeClass - target.condition.shields)
    ),
  });
  const firing = (context: NpcDecisionContext): NpcDecision => ({
    ...unchanged(context),
    beamShots: [{ weaponDefinitionId: 101, targetEntityId: context.player.id }],
  });

  it.each([false, true])('absorbs shields, overflows to hull and stops at exact zero (equipped=%s)', equipped => {
    const decisions = vi.fn(firing),
      hit = vi.fn(overflow),
      movement = vi.fn(rules.updateNpcMovement);
    const { world, game } = setup({ decideNpcCombat: decisions, resolvePrimaryHit: hit, updateNpcMovement: movement });
    const prepared = parseWorldState({
      ...world,
      entities: world.entities.map(actor =>
        actor.kind === 'player-ship'
          ? {
              ...actor,
              equipment: equipped ? actor.equipment : null,
              condition: { ...actor.condition, shields: 3, hull: 2 },
            }
          : actor
      ),
    });
    const next = step(prepared, game);
    expect(next.status).toBe('player-destroyed');
    expect(selectPlayerEntity(next).condition).toMatchObject({ shields: 0, hull: 0 });
    expect(decisions).toHaveBeenCalledTimes(1);
    expect(hit).toHaveBeenCalledTimes(1);
    expect(movement).not.toHaveBeenCalled();
    expect(actors(next)[1]).toEqual(actors(prepared)[1]);
    expect(next.npcBeamEvents).toHaveLength(1);
    expect(next.tick).toBe(prepared.tick + 1);
    expect(() => step(next, game)).toThrow('destroyed');
    expect(hit).toHaveBeenCalledTimes(1);
  });

  it('uses current durability for each sequential beam and saves captured presentation events', () => {
    const { world, game } = setup({ decideNpcCombat: firing, resolvePrimaryHit: overflow });
    const prepared = parseWorldState({
      ...world,
      entities: world.entities.map(actor =>
        actor.kind === 'player-ship'
          ? {
              ...actor,
              condition: { ...actor.condition, shields: 7 },
            }
          : actor
      ),
    });
    const next = step(prepared, game);
    expect(selectPlayerEntity(next).condition).toMatchObject({ shields: 0, hull: 77 });
    expect(next.npcBeamEvents.map(event => event.emitterEntityId)).toEqual(actors(world).map(actor => actor.id));
    expect(next.npcBeamEvents[0]).toMatchObject({
      tick: 1,
      origin: actors(world)[0]!.location.position,
      targetPosition: selectPlayerEntity(world).location.position,
    });
  });

  it('damages NPC beam victims while planet intents remain harmless', () => {
    const hit = vi.fn(overflow);
    const { world, game } = setup({
      resolvePrimaryHit: hit,
      decideNpcCombat: context => ({
        ...unchanged(context),
        combat: { ...context.self.combat, primaryWeaponTimer: 12 },
        beamShots: [
          { weaponDefinitionId: 101, targetEntityId: context.planetEntityId },
          {
            weaponDefinitionId: 101,
            targetEntityId: context.slots.find(slot => slot?.kind === 'npc-ship' && slot.id !== context.self.id)!.id,
          },
        ],
      }),
    });
    const next = phase(world, game);
    expect(hit).toHaveBeenCalledTimes(2);
    expect(actors(next).map(actor => actor.condition)).toEqual([
      { hull: 80, shields: 20 },
      { hull: 80, shields: 20 },
    ]);
    expect(actors(next).every(actor => actor.combat.primaryWeaponTimer === 12)).toBe(true);
    expect(next.npcBeamEvents).toHaveLength(4);
  });

  it('supplies original NPC size and weapon damage to the existing hit owner', () => {
    const hit = vi.fn(overflow);
    const { world, game } = setup({
      resolvePrimaryHit: hit,
      decideNpcCombat: context => ({
        ...unchanged(context),
        beamShots: [{ weaponDefinitionId: 101, targetEntityId: context.player.id }],
      }),
    });
    const sized = {
      ...game,
      catalog: {
        ...game.catalog,
        getShipDefinition: (id: number) => {
          const vessel = game.catalog.getShipDefinition(id);
          return vessel && id === 1 ? { ...vessel, sizeClass: 3 } : vessel;
        },
      },
    };
    const next = phase(world, sized);
    expect(hit.mock.calls[0]![0].attacker.sizeClass).toBe(3);
    expect(hit.mock.calls[0]![0].weapon).toEqual({ id: 101, baseDamage: 5 });
    expect(selectPlayerEntity(next).condition).toMatchObject({ shields: 0, hull: 75 });
    expect(next.npcBeamEvents.length).toBeGreaterThan(0);
    expect(
      next.npcBeamEvents.every(
        event => event.weaponDefinitionId === 101 && event.targetEntityId === selectPlayerEntity(next).id
      )
    ).toBe(true);
  });

  it.each([false, true])(
    'places repair before incoming fire and all decisions before movement (equipped=%s)',
    equipped => {
      const order: string[] = [];
      const { world, game } = setup({
        updatePlayerMovement: (...args) => {
          order.push('player');
          return rules.updatePlayerMovement(...args);
        },
        updateRepair: context => {
          order.push('repair');
          return { ...context.player, shields: context.player.shields + 1 };
        },
        decideNpcCombat: context => {
          order.push('decide');
          return firing(context);
        },
        resolvePrimaryHit: context => {
          order.push('hit');
          return overflow(context);
        },
        updateNpcMovement: (...args) => {
          order.push('move');
          return rules.updateNpcMovement(...args);
        },
      });
      const prepared = parseWorldState({
        ...world,
        entities: world.entities.map(actor =>
          actor.kind === 'player-ship'
            ? {
                ...actor,
                equipment: equipped ? actor.equipment : null,
                condition: { ...actor.condition, shields: 4, repairing: true },
              }
            : actor
        ),
      });
      const next = step(prepared, game);
      expect(order).toEqual(['player', 'repair', 'decide', 'hit', 'decide', 'hit', 'move', 'move']);
      expect(selectPlayerEntity(next).condition).toMatchObject({ shields: 0, hull: 75 });
    }
  );
});

describe('retaliation and saved continuation', () => {
  it.each([103, 104, 105])(
    'does not provoke for an undirected device or a targeted device with no emission (%s)',
    weaponDefinitionId => {
      const response = vi.fn<NonNullable<GameRules['respondToPlayerShot']>>(() => null);
      const { world, game } = setup({ respondToPlayerShot: response });
      const previous = selectPlayerEntity(world).armament;
      expect(
        applyPlayerShotResponse(
          world,
          previous,
          {
            ...previous,
            shotSequence: 1,
            lastAcceptedShot: { sequence: 1, tick: 1, weaponDefinitionId, targetEntityId: actors(world)[0]!.id },
          },
          game.rules
        )
      ).toBe(world);
      expect(response).not.toHaveBeenCalled();
    }
  );

  it('leaves generated-defender intent unchanged for an absent hook or an explicit null', () => {
    const { world, game } = setup();
    const prepared = parseWorldState({
      ...world,
      entities: world.entities.map(actor =>
        actor.kind === 'npc-ship'
          ? {
              ...actor,
              encounter: null,
              generation: {
                policyId: 'test-defense',
                governmentId: actor.governmentId,
                raceId: 1,
                name: 'Probe',
              },
            }
          : actor
      ),
    });
    const previous = selectPlayerEntity(prepared).armament;
    const emitted = {
      ...previous,
      shotSequence: 1,
      lastAcceptedShot: { sequence: 1, tick: 1, weaponDefinitionId: 101, targetEntityId: actors(prepared)[0]!.id },
    };
    const next = applyPlayerShotResponse(prepared, previous, emitted, game.rules);
    expect(next).toBe(prepared);
    expect(actors(next)[0]!.combat.alert).toBe('peaceful');
    expect(
      applyPlayerShotResponse(prepared, previous, emitted, { ...game.rules, respondToPlayerShot: () => null })
    ).toBe(prepared);
  });

  it('provokes on projectile launch and never repeats retaliation on delayed impact', () => {
    const response = vi.fn<NonNullable<GameRules['respondToPlayerShot']>>(context => ({
      targetEntityId: context.playerEntityId,
      alert: 'combat',
    }));
    const { world, game } = setup({
      respondToPlayerShot: response,
      evaluatePrimaryFire: () => ({ cooldownFramesBeforeEndOfTick: 4 }),
    });
    const armed = parseWorldState({
      ...world,
      entities: world.entities.map(actor =>
        actor.kind === 'player-ship'
          ? {
              ...actor,
              equipment: null,
              armament: { ...actor.armament, weaponDefinitionId: 102, cooldownRemainingFrames: 0 },
            }
          : actor
      ),
    });
    let current = step(selectWorldTarget(armed, actors(world)[0]!.id), game, true);
    expect(current.projectiles).toHaveLength(1);
    expect(response).toHaveBeenCalledTimes(1);
    Array.from({ length: 12 }).forEach(() => {
      current = step(current, game);
    });
    expect(actors(current)[0]!.condition.shields).toBeLessThan(actors(world)[0]!.condition.shields);
    expect(response).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    'responds exactly once to an accepted player emission before deciding (equipped=%s)',
    equipped => {
      const response = vi.fn<NonNullable<GameRules['respondToPlayerShot']>>(context => ({
        targetEntityId: context.playerEntityId,
        alert: 'combat',
      }));
      const { world, game } = setup({
        respondToPlayerShot: response,
        evaluatePrimaryFire: () => ({ cooldownFramesBeforeEndOfTick: 4 }),
        decideNpcCombat: context => {
          if (context.self.id === actors(world)[0]!.id) expect(context.self.combat.alert).toBe('combat');
          return unchanged(context);
        },
      });
      const armed = parseWorldState({
        ...world,
        entities: world.entities.map(actor =>
          actor.kind === 'player-ship'
            ? {
                ...actor,
                armament: { ...actor.armament, weaponDefinitionId: 101, cooldownRemainingFrames: 0 },
                equipment:
                  equipped && actor.equipment ? { ...actor.equipment, ownedWeaponIds: [101, null, null] } : null,
              }
            : actor
        ),
      });
      const next = step(selectWorldTarget(armed, actors(world)[0]!.id), game, true);
      expect(response).toHaveBeenCalledTimes(1);
      expect(actors(next)[0]!.navigation.targetEntityId).toBe(world.playerEntityId);
      step(next, game, true);
      expect(response).toHaveBeenCalledTimes(1);
    }
  );

  it('rejects an invalid response target without mutating the input', () => {
    const { world, game } = setup({ respondToPlayerShot: () => ({ targetEntityId: 'entity-999', alert: 'combat' }) });
    const previous = selectPlayerEntity(world).armament;
    expect(() =>
      applyPlayerShotResponse(
        world,
        previous,
        {
          ...previous,
          shotSequence: 1,
          lastAcceptedShot: { sequence: 1, tick: 1, weaponDefinitionId: 101, targetEntityId: actors(world)[0]!.id },
        },
        game.rules
      )
    ).toThrow();
    expect(actors(world)[0]!.combat.alert).toBe('peaceful');
  });

  it('continues saved cursors, timers, targets, hail and actor streams without reroll', () => {
    const { store, game } = setup({
      decideNpcCombat: context => ({
        ...unchanged(context),
        combat: {
          ...context.self.combat,
          alert: 'combat',
          scanCursor: context.self.combat.scanCursor + 1,
          strafing: true,
          rescueCursor: context.self.combat.rescueCursor + 2,
          primaryWeaponTimer:
            context.self.combat.primaryWeaponTimer === 'inert'
              ? 'inert'
              : (context.self.combat.primaryWeaponTimer ?? 12) - 1,
          secondaryWeaponTimer:
            context.self.combat.secondaryWeaponTimer === 'inert'
              ? 'inert'
              : (context.self.combat.secondaryWeaponTimer ?? 20) - 1,
          hail: 'delivered',
        },
        targetEntityId: context.player.id,
        targetOffset: { x: 9, y: -7 },
        randomState: nextRandomUnit(context.self.randomState).state,
      }),
    });
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    const saved = JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot()));
    const resumed = createAppStore(game);
    resumed.getState().restoreSaveSnapshot(saved);
    [store, resumed].forEach(candidate => candidate.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
    expect(resumed.getState().world).toEqual(store.getState().world);
    expect(actors(resumed.getState().world!)[0]!.combat).toEqual({
      blameDeath: false,
      cloaked: false,
      opacity: 100,
      fallbackPrimaryWeaponId: null,
      alert: 'combat',
      strafing: true,
      scanCursor: 2,
      rescueCursor: 4,
      primaryWeaponTimer: 10,
      secondaryWeaponTimer: 18,
      hail: 'delivered',
    });
  });
});
