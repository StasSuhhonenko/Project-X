/** C10c hit routing, immediate removal and atomic world-stream settlement. */
import { describe, expect, it, vi } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules as demoRules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { travelToSelectedDestination } from '../../src/features/travel/travel';
import { nextRandomInteger } from '../../src/random/seeded-random';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import type { GameRules } from '../../src/simulation/contracts/game-rules';
import type { LifecycleHitContext, LifecycleHitResult } from '../../src/simulation/contracts/lifecycle-rules';
import { advanceWorld } from '../../src/simulation/features/advance-world';
import {
  applyLifecycleHit,
  createLifecycleDefinitions,
  prepareActorHit,
} from '../../src/simulation/features/lifecycle-hit';
import { advanceNpcCombat } from '../../src/simulation/features/npc-combat';
import { parseWorldState, selectPlayerEntity, type WorldState } from '../../src/simulation/model/world-state';

const ships = (world: WorldState) => world.entities.filter(actor => actor.kind === 'npc-ship');
function setup(overrides: Partial<GameRules> = {}, content: unknown = demo) {
  const game = createGameModule(content, {
    ...demoRules,
    createVisitEncounter: context => ({
      randomState: context.randomState,
      ships: [1, 2].map(governmentId => ({
        definitionId: 1,
        governmentId,
        name: `Traffic ${governmentId}`,
        position: context.playerPosition,
        initialTarget: { kind: 'planet' as const },
      })),
    }),
    ...overrides,
    decideNpcCombat: overrides.decideNpcCombat
      ? context => (context.self.kind === 'station' ? null : overrides.decideNpcCombat!(context))
      : undefined,
  });
  const store = createAppStore(game);
  store.getState().startGame('lifecycle-survey');
  const world = store.getState().world!;
  const catalog = createLifecycleDefinitions(game.catalog);
  const hit = (
    state = world,
    attacker: LifecycleHitContext['attacker'] = { kind: 'player' },
    targetId = ships(state)[1]!.id
  ) =>
    prepareActorHit(
      state,
      targetId,
      attacker,
      attacker.kind === 'npc' ? attacker.sizeClass : 1,
      game.catalog.getWeaponDefinition(101)!,
      selectPlayerEntity(state).location.position,
      state.cameraZoom,
      game.rules,
      catalog,
      game.definition.systems,
      game.definition.lifecycle
    );
  const apply = (state: WorldState, prepared: ReturnType<typeof hit>) =>
    applyLifecycleHit(state, prepared, catalog, game.definition.progression);
  const phase = (state: WorldState) =>
    advanceNpcCombat(
      state,
      {
        rules: game.rules,
        definitions: game.catalog,
        systems: game.definition.systems,
        lifecycle: game.definition.lifecycle,
        progression: game.definition.progression,
      },
      new Set(state.entities.map(actor => actor.id))
    );
  return { game, store, world, hit, apply, phase };
}
function outcome(context: LifecycleHitContext): LifecycleHitResult {
  const blame = nextRandomInteger(context.randomState, 5);
  const dead = context.actor.remainingStrength === 0;
  const death = dead ? nextRandomInteger(blame.state, 7) : blame;
  return {
    playerAttributed: context.actor.targetsPlayer,
    blameDeath: context.actor.blameDeath || (blame.value === 1 && context.actor.targetsPlayer),
    randomState: death.state,
    stationMembershipUpdates: [],
    standingUpdates: [],
    strengthUpdates: [],
    spawns: [],
    communication: null,
    notice: null,
    ...(dead ? { tallyDelta: { journeys: 1 } } : {}),
  };
}

describe('universal ship hit owner', () => {
  it('round-trips stationless generated replacements and rejects forged identities atomically', () => {
    const content = structuredClone(demo);
    content.systems.find(system => system.id === 1)!.stations = [];
    content.starts.find(start => start.id === 'lifecycle-survey')!.player.systemId = 1;
    const { store, world, hit, apply } = setup(
      {
        // This independent fixture permits the same authenticated identity at
        // the stationless destination; all original identity predicates run.
        validateGeneratedActor: context => demoRules.validateGeneratedActor!({ ...context, systemId: 3 }),
        resolvePrimaryHit: () => ({ hull: 0, shields: 0 }),
        resolveLifecycleHit: context => ({
          ...outcome(context),
          spawns: [
            {
              definitionId: 1,
              governmentId: 1,
              raceId: 1,
              name: 'Archive Moth',
              position: { x: 500, y: 500 },
              rotationDegrees: 0,
              targetEntityId: context.planetEntityId,
            },
          ],
        }),
      },
      content
    );
    expect(world.entities.some(actor => actor.kind === 'station')).toBe(false);
    const settled = apply(world, hit());
    const replacement = ships(settled).find(actor => actor.generation)!;
    expect(replacement.generation?.name).toBe('Archive Moth');
    const snapshot = { ...store.getState().captureSaveSnapshot(), world: settled };
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(snapshot)));
    expect(store.getState().world).toEqual({ ...settled, actorDeathEvents: [] });
    const before = store.getState().world;
    const forged = {
      ...snapshot,
      world: {
        ...settled,
        entities: settled.entities.map(actor =>
          actor.id === replacement.id
            ? { ...replacement, generation: { ...replacement.generation!, name: 'Forged replacement' } }
            : actor
        ),
      },
    };
    expect(() => store.getState().restoreSaveSnapshot(forged)).toThrow('Saved generated actor is incompatible');
    expect(store.getState().world).toBe(before);
  });
  it.each(['player', 'npc'] as const)(
    'routes %s identity, size, current target, allegiance and world facts once',
    kind => {
      const policy = vi.fn(outcome);
      const damage = vi.fn(demoRules.resolvePrimaryHit);
      const { world, hit } = setup({ resolveLifecycleHit: policy, resolvePrimaryHit: damage });
      const attacker = kind === 'player' ? { kind } : { kind, id: ships(world)[0]!.id, sizeClass: 2 };
      hit(world, attacker);
      expect(policy).toHaveBeenCalledTimes(1);
      expect(policy.mock.calls[0]![0]).toMatchObject({
        attacker,
        actor: { id: ships(world)[1]!.id, governmentId: 2, targetsPlayer: false, generation: null },
        system: { id: 3, governmentId: 1 },
        randomState: world.randomState,
      });
      expect(damage.mock.calls[0]![0].attacker.sizeClass).toBe(kind === 'player' ? 1 : 2);
      expect(Object.isFrozen(policy.mock.calls[0]![0].actor)).toBe(true);
    }
  );

  it.each([false, true])(
    'latches blame only on draw 1 and current player targeting=%s, never clears',
    targetsPlayer => {
      const { world, hit, apply } = setup({ resolveLifecycleHit: outcome });
      Array.from({ length: 30 }, (_, randomState) => {
        const candidate = parseWorldState({
          ...world,
          randomState,
          entities: world.entities.map(actor =>
            actor.id === ships(world)[1]!.id && actor.kind === 'npc-ship'
              ? {
                  ...actor,
                  navigation: { ...actor.navigation, targetEntityId: targetsPlayer ? world.playerEntityId : null },
                }
              : actor
          ),
        });
        const next = apply(candidate, hit(candidate));
        expect(ships(next)[1]!.combat.blameDeath).toBe(targetsPlayer && nextRandomInteger(randomState, 5).value === 1);
        expect(next.randomState).toBe(nextRandomInteger(randomState, 5).state);
        expect(ships(candidate)[1]!.combat.blameDeath).toBe(false);
        const latched = parseWorldState({
          ...candidate,
          entities: candidate.entities.map(actor =>
            actor.kind === 'npc-ship' ? { ...actor, combat: { ...actor.combat, blameDeath: true } } : actor
          ),
        });
        expect(ships(apply(latched, hit(latched)))[1]!.combat.blameDeath).toBe(true);
      });
    }
  );

  it('settles a lethal beam before the later slot, draws hit then death, increments one tally and leaves a hole', () => {
    const decisions: string[] = [];
    let victimId = '';
    const { world, phase, hit, apply } = setup({
      resolvePrimaryHit: () => ({ hull: 0, shields: 0 }),
      resolveLifecycleHit: outcome,
      decideNpcCombat: context => {
        decisions.push(context.self.id);
        return {
          combat: context.self.combat,
          targetEntityId: context.self.targetEntityId,
          targetOffset: context.self.targetOffset,
          randomState: context.self.randomState,
          actorWrites: [],
          projectileShots: [],
          departure: null,
          notice: null,
          beamShots:
            context.self.id !== victimId
              ? [0, 1].map(() => ({ weaponDefinitionId: 101, targetEntityId: victimId }))
              : [],
        };
      },
    });
    victimId = ships(world)[1]!.id;
    const priorBytes = JSON.stringify(world);
    const next = phase(world);
    expect(decisions).toEqual([ships(world)[0]!.id]);
    expect(next.entities.some(actor => actor.id === victimId)).toBe(false);
    expect(next.specialActorSlots[world.specialActorSlots.indexOf(victimId)]).toBeNull();
    expect(next.npcBeamEvents).toHaveLength(1);
    expect(next.randomState).toBe(nextRandomInteger(nextRandomInteger(world.randomState, 5).state, 7).state);
    expect(next.progression!.tallies.journeys).toBe(world.progression!.tallies.journeys! + 1);
    expect(next.progression!.experience).toEqual(world.progression!.experience);
    expect(next.progression!.randomState).toBe(world.progression!.randomState);
    expect(hit(next, { kind: 'player' }, victimId)).toBeNull();
    expect(apply(next, null)).toBe(next);
    expect(JSON.stringify(world)).toBe(priorBytes);
    expect(ships(next)[0]!.combat).not.toBe(ships(world)[0]!.combat);
  });

  it.each([undefined, () => null])(
    'removes without outcomes when no policy is declared, including an unowned system',
    policy => {
      const { game, world, apply } = setup({ resolvePrimaryHit: () => ({ hull: 0, shields: 0 }) });
      const catalog = createLifecycleDefinitions(game.catalog);
      const target = ships(world)[1]!;
      const fallbackRules = { ...game.rules };
      if (policy === undefined) delete fallbackRules.resolveLifecycleHit;
      if (policy) fallbackRules.resolveLifecycleHit = policy;
      const prepared = prepareActorHit(
        world,
        target.id,
        { kind: 'player' },
        1,
        game.catalog.getWeaponDefinition(101)!,
        selectPlayerEntity(world).location.position,
        world.cameraZoom,
        fallbackRules,
        catalog,
        game.definition.systems.map(system => ({ ...system, governmentId: null })),
        game.definition.lifecycle
      );
      const next = apply(world, prepared);
      expect(next.entities.some(actor => actor.id === target.id)).toBe(false);
      expect(next.randomState).toBe(world.randomState);
      expect(next.progression).toEqual(world.progression);
      expect(selectPlayerEntity(next).feedback.notice?.code).toBe('npc-destroyed');
    }
  );

  it.each(['clear blame', 'survivor tally', 'foreign tally', 'increasing damage'])('rejects %s atomically', failure => {
    const { world, hit, apply } = setup({
      resolvePrimaryHit: context =>
        failure === 'increasing damage'
          ? { ...context.target.condition, hull: 9999 }
          : failure === 'foreign tally'
            ? { hull: 0, shields: 0 }
            : demoRules.resolvePrimaryHit(context),
      resolveLifecycleHit: context => ({
        ...outcome(context),
        blameDeath: false,
        ...(failure === 'survivor tally' ? { tallyDelta: { journeys: 1 } } : {}),
        ...(failure === 'foreign tally' ? { tallyDelta: { unknown: 1 } } : {}),
      }),
    });
    const before = parseWorldState({
      ...world,
      entities: world.entities.map(actor =>
        actor.kind === 'npc-ship'
          ? { ...actor, combat: { ...actor.combat, blameDeath: failure === 'clear blame' } }
          : actor
      ),
    });
    const bytes = JSON.stringify(before);
    expect(() => apply(before, hit(before))).toThrow();
    expect(JSON.stringify(before)).toBe(bytes);
  });

  it('round-trips saved blame for every ship, rejects missing/nonboolean bits and obsolete generation flags atomically', () => {
    const { store } = setup();
    const saved = store.getState().captureSaveSnapshot();
    const latched = {
      ...saved,
      world: {
        ...saved.world,
        entities: saved.world.entities.map(actor =>
          actor.kind === 'npc-ship' ? { ...actor, combat: { ...actor.combat, blameDeath: true } } : actor
        ),
      },
    };
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(latched)));
    expect(store.getState().captureSaveSnapshot()).toEqual(latched);
    [undefined, 1, null, 'true'].forEach(blameDeath => {
      const before = store.getState().world;
      expect(() =>
        store.getState().restoreSaveSnapshot({
          ...latched,
          world: {
            ...latched.world,
            entities: latched.world.entities.map(actor =>
              actor.kind === 'npc-ship' ? { ...actor, combat: { ...actor.combat, blameDeath } } : actor
            ),
          },
        })
      ).toThrow();
      expect(store.getState().world).toBe(before);
    });
    expect(() => store.getState().restoreSaveSnapshot({ ...latched, saveSchemaVersion: 14 })).toThrow();
    expect(() =>
      store.getState().restoreSaveSnapshot({
        ...latched,
        world: {
          ...latched.world,
          entities: latched.world.entities.map(actor =>
            actor.kind === 'npc-ship'
              ? {
                  ...actor,
                  encounter: null,
                  generation: {
                    policyId: 'survey-retirement',
                    governmentId: actor.governmentId,
                    raceId: 1,
                    name: 'Archive Moth',
                    playerAttributed: true,
                    blameDeath: true,
                  },
                }
              : actor
          ),
        },
      })
    ).toThrow();
  });
});

it('projects station governments and applies station response writes and damage', () => {
  let stationId = '';
  const observed: LifecycleHitContext[] = [];
  const { world, phase } = setup({
    resolveLifecycleHit: context => {
      observed.push(context);
      return outcome(context);
    },
    decideNpcCombat: context => {
      const station = context.slots.find(slot => slot?.kind === 'station')!;
      expect(station.governmentId).toBe(context.localGovernmentId);
      stationId = station.id;
      return {
        combat: context.self.combat,
        targetEntityId: station.id,
        targetOffset: context.self.targetOffset,
        randomState: context.self.randomState,
        projectileShots: [],
        departure: null,
        actorWrites: [{ actorId: station.id, targetEntityId: context.self.id, alert: 'combat' }],
        beamShots: [{ weaponDefinitionId: 101, targetEntityId: station.id }],
        notice: null,
      };
    },
  });
  const next = phase(world);
  const before = world.entities.find(actor => actor.id === stationId)!;
  const after = next.entities.find(actor => actor.id === stationId)!;
  if (before.kind !== 'station' || after.kind !== 'station') throw Error('Missing station');
  expect(after.combat!.strength).toBe(before.combat!.strength - 10);
  expect(after.combat!.navigation.targetEntityId).toBe(ships(world)[1]!.id);
  expect(after.combat!.state.alert).toBe('combat');
  expect(observed).toHaveLength(2);
});

it('appends replacement IDs after a dead slot and excludes replacements from this tick decisions and movement', () => {
  const decided: string[] = [];
  const moved: string[] = [];
  let victimId = '';
  const { world, phase } = setup({
    resolvePrimaryHit: () => ({ hull: 0, shields: 0 }),
    resolveLifecycleHit: context => ({
      ...outcome(context),
      spawns: [
        {
          definitionId: 1,
          governmentId: 1,
          raceId: 1,
          name: 'Archive Moth',
          position: { x: 500, y: 500 },
          rotationDegrees: 0,
          targetEntityId: context.planetEntityId,
        },
      ],
    }),
    decideNpcCombat: context => {
      decided.push(context.self.id);
      return {
        combat: context.self.combat,
        targetEntityId: context.self.targetEntityId,
        targetOffset: context.self.targetOffset,
        randomState: context.self.randomState,
        actorWrites: [],
        projectileShots: [],
        departure: null,
        beamShots: [{ weaponDefinitionId: 101, targetEntityId: victimId }],
        notice: null,
      };
    },
    updateNpcMovement: (...args) => {
      moved.push(JSON.stringify(args[0].position));
      return demoRules.updateNpcMovement(...args);
    },
  });
  victimId = ships(world)[1]!.id;
  const next = phase(world);
  const replacement = ships(next).find(actor => actor.generation !== null)!;
  expect(replacement.id).not.toBe(victimId);
  expect(replacement.id).toBe(`entity-${world.nextEntitySequence}`);
  expect(next.specialActorSlots).toEqual([
    ...world.specialActorSlots.map(id => (id === victimId ? null : id)),
    replacement.id,
  ]);
  expect(decided).toEqual([ships(world)[0]!.id]);
  expect(moved).toHaveLength(1);
  expect(replacement.location.position).toEqual({ x: 500, y: 500 });
  expect(replacement.combat.blameDeath).toBe(false);
  expect(replacement.generation).not.toHaveProperty('blameDeath');
  expect(replacement.generation).not.toHaveProperty('playerAttributed');
});

it('damages an NPC beam survivor once and preserves untouched history without aliasing input facts', () => {
  let victimId = '';
  const { world, phase } = setup({
    resolveLifecycleHit: outcome,
    decideNpcCombat: context => ({
      combat: context.self.combat,
      targetEntityId: context.self.targetEntityId,
      targetOffset: context.self.targetOffset,
      randomState: context.self.randomState,
      actorWrites: [],
      projectileShots: [],
      departure: null,
      notice: null,
      beamShots: context.self.id !== victimId ? [{ weaponDefinitionId: 101, targetEntityId: victimId }] : [],
    }),
  });
  victimId = ships(world)[1]!.id;
  const next = phase(world);
  expect(ships(next)[1]!.condition).toEqual({ hull: 80, shields: 20 });
  expect(ships(world)[1]!.condition).toEqual({ hull: 80, shields: 25 });
  expect(next.randomState).toBe(nextRandomInteger(world.randomState, 5).state);
  expect(Object.isFrozen(ships(next)[1]!.condition)).toBe(true);
  expect(next.progression).toEqual(world.progression);
});

it('rejects decision-authored blame writes and stale or repeated prepared hits', () => {
  const { world, phase, hit, apply } = setup({
    resolveLifecycleHit: outcome,
    decideNpcCombat: context => ({
      combat: { ...context.self.combat, blameDeath: true },
      targetEntityId: context.self.targetEntityId,
      targetOffset: context.self.targetOffset,
      randomState: context.self.randomState,
      actorWrites: [],
      projectileShots: [],
      departure: null,
      beamShots: [],
      notice: null,
    }),
  });
  expect(() => phase(world)).toThrow('cannot change hit blame');
  const prepared = hit();
  const next = apply(world, prepared);
  expect(() => apply(next, prepared)).toThrow('facts changed');
});

it('supports a complete module without lifecycle content in an unowned system', () => {
  const withoutPolicy = { ...demoRules, resolvePrimaryHit: () => ({ hull: 0, shields: 0 }) };
  delete withoutPolicy.resolveLifecycleHit;
  const game = createGameModule(
    {
      ...demo,
      lifecycle: undefined,
      systems: demo.systems.map(system => ({ ...system, governmentId: null })),
      starts: demo.starts.map(start => ({ ...start, systemStandingDefaults: undefined })),
    },
    withoutPolicy
  );
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  const world = store.getState().world!;
  const target = ships(world)[0]!;
  const catalog = createLifecycleDefinitions(game.catalog);
  const prepared = prepareActorHit(
    world,
    target.id,
    { kind: 'player' },
    1,
    game.catalog.getWeaponDefinition(101)!,
    selectPlayerEntity(world).location.position,
    world.cameraZoom,
    game.rules,
    catalog,
    game.definition.systems
  );
  const next = applyLifecycleHit(world, prepared, catalog, game.definition.progression);
  expect(next.lifecycle.stationSpawnSlots).toBeNull();
  expect(next.entities.some(actor => actor.id === target.id)).toBe(false);
  expect(next.progression).toEqual(world.progression);
  expect(next.randomState).toBe(world.randomState);
});

describe('transient actor death events', () => {
  it.each(['player', 'npc', 'station'] as const)(
    'publishes one event for a %s-caused death, independent of selection and notice',
    attackerKind => {
      const { world, hit, apply } = setup({ resolvePrimaryHit: () => ({ hull: 0, shields: 0 }) });
      const attacker =
        attackerKind === 'player'
          ? { kind: 'player' as const }
          : {
              kind: 'npc' as const,
              id: (attackerKind === 'station'
                ? world.entities.find(actor => actor.kind === 'station')!
                : ships(world)[0]!
              ).id,
              sizeClass: 1,
            };
      const target = ships(world)[1]!;
      const next = apply(world, hit(world, attacker, target.id));
      expect(next.actorDeathEvents).toEqual([
        {
          actorEntityId: target.id,
          kind: 'npc-ship',
          definitionId: target.definitionId,
          position: target.location.position,
          rotationDegrees: target.location.rotationDegrees,
          tick: world.tick,
        },
      ]);
      expect(Object.isFrozen(next.actorDeathEvents[0]!.position)).toBe(true);
      expect(hit(next, attacker, target.id)).toBeNull();
      expect(apply(next, null).actorDeathEvents).toHaveLength(1);
      const overwritten = parseWorldState({
        ...next,
        entities: next.entities.map(actor =>
          actor.kind === 'player-ship'
            ? {
                ...actor,
                feedback: { ...actor.feedback, notice: { sequence: 100, code: 'npc-hail', message: 'A hail' } },
              }
            : actor
        ),
      });
      expect(overwritten.actorDeathEvents).toEqual(next.actorDeathEvents);
    }
  );

  it('keeps simultaneous deaths, omits them from saves and clears forged restored presentation history', () => {
    const { store, world, hit, apply } = setup({ resolvePrimaryHit: () => ({ hull: 0, shields: 0 }) });
    const first = apply(world, hit(world, { kind: 'player' }, ships(world)[0]!.id));
    const second = apply(first, hit(first, { kind: 'player' }, ships(world)[1]!.id));
    expect(second.actorDeathEvents).toHaveLength(2);
    const snapshot = { ...store.getState().captureSaveSnapshot(), world: second };
    store.getState().restoreSaveSnapshot(snapshot);
    expect(store.getState().world!.actorDeathEvents).toEqual([]);
    expect(store.getState().captureSaveSnapshot().world.actorDeathEvents).toEqual([]);
    expect(() =>
      parseWorldState({ ...second, actorDeathEvents: [...second.actorDeathEvents, second.actorDeathEvents[0]] })
    ).toThrow();
  });
});

it('publishes a station death from the same owner, and the next real tick expires death ink', () => {
  const { game, world, hit, apply } = setup({ resolveStationHit: () => 0 });
  const station = world.entities.find(actor => actor.kind === 'station')!;
  if (station.kind !== 'station' || !station.combat) throw Error('Fixture requires a combat station.');
  const killed = apply(world, hit(world, { kind: 'player' }, station.id));
  expect(killed.actorDeathEvents).toMatchObject([
    { actorEntityId: station.id, kind: 'station', definitionId: station.definitionId },
  ]);
  const next = advanceWorld({
    world: killed,
    controls: IDLE_PLAYER_CONTROLS,
    zoomLevels: game.definition.gameplayZoomLevels,
    definitions: game.catalog,
    rules: game.rules,
    systems: game.definition.systems,
    lifecycle: game.definition.lifecycle,
    combatGeometry: game.definition.combatGeometry,
    progression: game.definition.progression,
  });
  expect(next.actorDeathEvents).toEqual([]);
  // Travel replaces the visit without treating its survivors as deaths, and
  // drops completed death ink even when departure follows a kill immediately.
  const destination = game.definition.systems.find(
    system => system.id !== selectPlayerEntity(killed).location.systemId
  )!;
  const arrival = travelToSelectedDestination(
    { ...killed, selectedDestinationSystemId: destination.id },
    {
      systems: game.definition.systems,
      vessel: game.catalog.getShipDefinition(selectPlayerEntity(killed).definitionId)!,
      resourceIds: game.definition.resources.map(resource => resource.id),
      rules: game.rules,
      daysPerMajor: game.definition.calendar.daysPerMajor,
      lifecycle: game.definition.lifecycle,
      progression: game.definition.progression,
    }
  );
  expect(arrival.actorDeathEvents).toEqual([]);
});

describe('delayed death notices', () => {
  const notice = { code: 'probe-boom', message: 'Boom.' };
  const delayed = (context: LifecycleHitContext): LifecycleHitResult => ({
    ...outcome(context),
    ...(context.actor.remainingStrength === 0 ? { notice, noticeDelayTicks: 3 } : {}),
  });

  it('settles the death at once and posts its notice only when the NPC phase reaches the due tick', () => {
    const { world, hit, apply, phase } = setup({
      resolveLifecycleHit: delayed,
      resolvePrimaryHit: () => ({ hull: 0, shields: 0 }),
    });
    const before = selectPlayerEntity(world).feedback.notice;
    const target = ships(world)[1]!;
    const dead = apply(world, hit(world));
    // Removal, death event and outcomes are immediate; only the wording waits.
    expect(dead.entities.some(actor => actor.id === target.id)).toBe(false);
    expect(dead.actorDeathEvents).toHaveLength(1);
    expect(selectPlayerEntity(dead).feedback.notice).toEqual(before);
    expect(dead.scheduledNotices).toEqual([{ dueTick: world.tick + 3, notice }]);
    // Later ticks: death events are cleared before the next tick in normal play.
    const at = (tick: number) => phase(parseWorldState({ ...dead, actorDeathEvents: [], tick }));
    expect(selectPlayerEntity(at(world.tick + 2)).feedback.notice).toEqual(before);
    const due = at(world.tick + 3);
    expect(selectPlayerEntity(due).feedback.notice).toEqual({ ...notice, sequence: (before?.sequence ?? 0) + 1 });
    expect(due.scheduledNotices).toEqual([]);
  });
});
