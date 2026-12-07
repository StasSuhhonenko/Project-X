/** C10c source death policy: exact random bounds/order plus real engine hits. */
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import type { LifecycleHitContext } from '@engine/simulation/contracts/lifecycle-rules';
import {
  applyLifecycleHit,
  createLifecycleDefinitions,
  prepareActorHit,
} from '@engine/simulation/features/lifecycle-hit';
import { advanceNpcCombat } from '@engine/simulation/features/npc-combat';
import { parseWorldState, selectPlayerEntity } from '@engine/simulation/model/world-state';
import {
  C2_DEFENDER_SYSTEM_IDS,
  lifecycleMetadata,
  standingDefaults,
  STRENGTH_SYSTEM_IDS,
} from '../features/population/lifecycle-content';
import { planLifecycleHit, resolveLifecycleHit } from '../features/population/station-lifecycle';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { withSeededRunabout } from './seeded-runabout';

const game = createGameModule(withSeededRunabout(pack), rules);
function context(systemId = 8): LifecycleHitContext {
  const row = lifecycleMetadata.governments.find(row => row.systemId === systemId)!;
  return {
    attacker: { kind: 'npc', id: 'entity-4', sizeClass: 4 },
    system: {
      id: systemId,
      governmentId: row.governmentId || null,
      opposingGovernmentId: row.opposingGovernmentId,
      initialStrength: row.initialStrength,
      strength: row.initialStrength,
    },
    actor: {
      id: 'entity-3',
      kind: 'npc-ship',
      definitionId: 1,
      sizeClass: 2,
      governmentId: row.governmentId || 12,
      stationIdentity: null,
      generation: null,
      targetsPlayer: true,
      playerAttributed: false,
      blameDeath: false,
      remainingStrength: 0,
    },
    systemStanding: standingDefaults('earth-officer'),
    // The source start census: no government has changed hands yet.
    systemGovernments: lifecycleMetadata.governments,
    stationMembershipOverrides: [],
    remainingConstructedStationCount: 0,
    stationSlots: [null, 'entity-5'],
    planetEntityId: 'entity-2',
    playerPosition: { x: 0, y: 0 },
    cameraZoom: 1,
    randomState: 1,
  };
}
function plan(ctx: LifecycleHitContext, values: number[] = []) {
  const queue = [...values];
  const bounds: number[] = [];
  const result = planLifecycleHit(ctx, bound => {
    bounds.push(bound);
    const value = queue.shift() ?? 0;
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThan(bound);
    return value;
  });
  expect(queue).toEqual([]);
  return { result, bounds };
}
const standing = (ctx: LifecycleHitContext, id: number) => ctx.systemStanding.find(row => row.systemId === id)!.value;

describe('C10c universal ship death outcomes', () => {
  it('persists all ordinary strength without widening the reviewed C2 defender scope', () => {
    expect(STRENGTH_SYSTEM_IDS).toEqual(game.definition.lifecycle!.strengthSystemIds);
    expect(STRENGTH_SYSTEM_IDS).toHaveLength(48);
    expect(C2_DEFENDER_SYSTEM_IDS).toHaveLength(32);
    expect(C2_DEFENDER_SYSTEM_IDS.includes(8)).toBe(false);
  });
  it('pins blame, friendly, roster, name, coordinates, coin and cached target bound', () => {
    const ctx = context();
    const { result, bounds } = plan(ctx, [1, 3, 0, 0, 10, 2, 20, 3, 1, 1]);
    expect(bounds).toEqual([5, 5, 7, 219, 5000, 5000, 5000, 5000, 2, 2]);
    expect(result.blameDeath).toBe(true);
    expect(result.standingUpdates.find(row => row.systemId === 8)?.value).toBe(standing(ctx, 8) - 6 - 1);
    expect(result.strengthUpdates).toEqual([{ systemId: 8, value: 4180 }]);
    expect(result.spawns[0]).toMatchObject({ definitionId: 33, name: 'ISS Miranda', targetEntityId: 'entity-5' });
  });
  it('takes independent friendly and enemy draws for overlapping governments and merges local fan-out', () => {
    const original = context();
    const ctx = { ...original, system: { ...original.system, opposingGovernmentId: 1 } };
    const { result, bounds } = plan(ctx, [0, 2, 4]);
    expect(bounds).toEqual([5, 5, 5, 7, 219, 5000, 5000, 5000, 5000, 2]);
    expect(result.tallyDelta).toEqual({ mercenary: 1 });
    expect(result.standingUpdates.filter(row => row.systemId === 8)).toEqual([
      { systemId: 8, value: standing(ctx, 8) - 4 + 8 - 1 },
    ]);
  });
  it.each([2, 15])('enemy government %s gains one Mercinary and fans out by victim government', governmentId => {
    const original = context();
    const ctx = { ...original, actor: { ...original.actor, governmentId } };
    const { result, bounds } = plan(ctx, [0, 4]);
    expect(bounds).toEqual([5, 5]);
    expect(result.tallyDelta).toEqual({ mercenary: 1 });
    const expected = new Map([[8, standing(ctx, 8) + 8]]);
    lifecycleMetadata.governments
      .filter(row => row.governmentId === governmentId && row.systemId <= 51)
      .forEach(row => expected.set(row.systemId, (expected.get(row.systemId) ?? standing(ctx, row.systemId)) - 1));
    expect(result.standingUpdates).toEqual(
      [...expected].sort(([a], [b]) => a - b).map(([systemId, value]) => ({ systemId, value }))
    );
    expect(result.spawns).toEqual([]);
  });
  it('unblamed crossfire skips gated draws/effects but still loses strength and replaces a local ship', () => {
    const original = context();
    const { result, bounds } = plan({ ...original, actor: { ...original.actor, targetsPlayer: false } }, [1]);
    expect(bounds).toEqual([5, 7, 219, 5000, 5000, 5000, 5000, 2]);
    expect(result.blameDeath).toBe(false);
    expect(result.standingUpdates).toEqual([]);
    expect(result.tallyDelta).toBeUndefined();
    expect(result.strengthUpdates).toEqual([{ systemId: 8, value: 4180 }]);
    expect(result.spawns).toHaveLength(1);
  });
  it.each([19, 20, 21])('replacement uses updated strength strictly above zero (prior %s)', strength => {
    const original = context();
    const ctx = {
      ...original,
      system: { ...original.system, strength },
      actor: { ...original.actor, targetsPlayer: false },
    };
    const { result } = plan(ctx);
    expect(result.strengthUpdates).toEqual([{ systemId: 8, value: strength - 20 }]);
    expect(result.spawns).toHaveLength(strength > 20 ? 1 : 0);
  });
  it('survivors consume only blame, latch only player targeting and never clear prior blame', () => {
    const original = context();
    [false, true].forEach(targetsPlayer => {
      const ctx = { ...original, actor: { ...original.actor, targetsPlayer, remainingStrength: 1 } };
      const { result, bounds } = plan(ctx, [1]);
      expect(bounds).toEqual([5]);
      expect(result.blameDeath).toBe(targetsPlayer);
      expect(result.standingUpdates).toEqual([]);
      expect(result.spawns).toEqual([]);
      expect(plan({ ...ctx, actor: { ...ctx.actor, blameDeath: true } }).result.blameDeath).toBe(true);
    });
  });
  it('sticky blame opens the gate after retargeting; local16 suppresses only the blame arm and census', () => {
    const original = context();
    const blamed = {
      ...original,
      actor: { ...original.actor, targetsPlayer: false, blameDeath: true, governmentId: 15 },
    };
    expect(plan(blamed).result.tallyDelta).toEqual({ mercenary: 1 });
    const fleetSystem = { ...blamed, system: { ...blamed.system, governmentId: 16 } };
    expect(plan(fleetSystem).result.tallyDelta).toBeUndefined();
    expect(plan(fleetSystem).result.strengthUpdates).toEqual([]);
    expect(plan({ ...fleetSystem, actor: { ...fleetSystem.actor, targetsPlayer: true } }).result.tallyDelta).toEqual({
      mercenary: 1,
    });
  });
  it('unowned government0 keeps merchant12 friendly, census negative and no local replacement', () => {
    const ctx = context(10);
    const { result, bounds } = plan(ctx, [0, 3]);
    expect(bounds).toEqual([5, 5]);
    expect(result.standingUpdates).toEqual([{ systemId: 10, value: standing(ctx, 10) - 6 }]);
    expect(result.strengthUpdates).toEqual([{ systemId: 10, value: -20 }]);
    expect(result.spawns).toEqual([]);
  });
  it('no generation profile is needed: Borg local replacement uses complete shared shipdefaults', () => {
    const { result, bounds } = plan(context(34));
    expect(bounds).toEqual([5, 5, 1, 219, 5000, 5000, 5000, 5000, 2]);
    expect(result.spawns[0]).toMatchObject({ definitionId: 44, governmentId: 14, raceId: 1 });
    expect(result.strengthUpdates).toEqual([{ systemId: 34, value: 49980 }]);
  });
  it('outside declared strength/standing scope ordinary deaths do not invent persistent keys or throw', () => {
    const original = context();
    const ctx = {
      ...original,
      system: { id: 52, governmentId: 15, opposingGovernmentId: null, strength: null, initialStrength: 1500 },
      actor: { ...original.actor, governmentId: 15 },
    };
    const { result, bounds } = plan(ctx, [0, 2]);
    expect(bounds).toEqual([5, 5, 5]); // local pirate is both friendly and enemy.
    expect(result.standingUpdates).toEqual([]);
    expect(result.strengthUpdates).toEqual([]);
    expect(result.spawns).toEqual([]);
    expect(result.tallyDelta).toEqual({ mercenary: 1 });
  });
});

describe('C10c real BM1 hit integration', () => {
  it('a stationless system without a C2 profile persists loss and publishes a valid local replacement', () => {
    const selected = createGameModule(withSeededRunabout(pack), {
      ...rules,
      // One ordinary encounter fixture in the real Borg start. The production
      // death/createship/validation owners and authored system data are intact.
      createVisitEncounter: ctx => ({
        randomState: ctx.randomState,
        ships: [
          {
            definitionId: 44,
            governmentId: 14,
            name: 'Census probe',
            position: ctx.playerPosition,
            initialTarget: { kind: 'planet' },
          },
        ],
      }),
    });
    const store = createAppStore(selected);
    store.getState().startGame('borg');
    const initial = store.getState().world!;
    const victim = initial.entities.filter(actor => actor.kind === 'npc-ship').find(actor => actor.encounter)!;
    const definition = selected.catalog.getShipDefinition(victim.definitionId)!;
    const damaged = parseWorldState({
      ...initial,
      entities: initial.entities.map(actor =>
        actor.id === victim.id && actor.kind === 'npc-ship'
          ? {
              ...actor,
              condition: { hull: 1, shields: 0 },
              navigation: { ...actor.navigation, targetEntityId: initial.playerEntityId },
            }
          : actor
      ),
    });
    const catalog = createLifecycleDefinitions(selected.catalog);
    const prepared = prepareActorHit(
      damaged,
      victim.id,
      { kind: 'player' },
      1,
      selected.catalog.getWeaponDefinition(1)!,
      selectPlayerEntity(damaged).location.position,
      1,
      rules,
      catalog,
      selected.definition.systems,
      selected.definition.lifecycle
    )!;
    const killed = applyLifecycleHit(damaged, prepared, catalog, selected.definition.progression);
    expect(killed.lifecycle.systemStrength.find(row => row.systemId === 34)?.value).toBe(
      50000 - definition.sizeClass * 10
    );
    expect(killed.entities.filter(actor => actor.kind === 'npc-ship')).toMatchObject([
      {
        definitionId: 44,
        governmentId: 14,
        generation: { policyId: 'bm1-station-lifecycle', governmentId: 14, raceId: 1 },
      },
    ]);
    store.getState().restoreSaveSnapshot({ ...store.getState().captureSaveSnapshot(), world: killed });
    const saved = JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot()));
    store.getState().restoreSaveSnapshot(saved);
    expect(store.getState().world).toEqual({ ...killed, actorDeathEvents: [] });
  });
  function setup() {
    const store = createAppStore(game);
    store.getState().startGame('earth-officer');
    const world = store.getState().world!;
    const ships = world.entities.filter(actor => actor.kind === 'npc-ship');
    const local = ships.find(actor => actor.governmentId === 1)!;
    const enemy = ships.find(actor => actor.governmentId === 2)!;
    expect(local).toBeDefined();
    expect(enemy).toBeDefined();
    const arranged = parseWorldState({
      ...world,
      entities: world.entities.map(actor => {
        if (actor.kind !== 'npc-ship') return actor;
        if (actor.id === local.id) {
          const definition = game.catalog.getShipDefinition(33)!;
          return {
            ...actor,
            definitionId: 33,
            condition: { hull: definition.maximumHull, shields: definition.maximumShields },
            location: { ...actor.location, position: { x: 1000, y: 1000 } },
            navigation: {
              ...actor.navigation,
              targetEntityId: world.entities.find(entity => entity.kind === 'planet')!.id,
            },
            combat: { ...actor.combat, scanCursor: world.specialActorSlots.indexOf(enemy.id) },
          };
        }
        if (actor.id === enemy.id)
          return {
            ...actor,
            condition: { hull: 1, shields: 0 },
            location: { ...actor.location, position: { x: 1001, y: 1001 } },
          };
        return actor;
      }),
    });
    const catalog = createLifecycleDefinitions(game.catalog);
    return { store, world: arranged, local, enemy, catalog };
  }
  it('a real opposing encounter acquires, fires next lead and kills without unblamed rewards', () => {
    const { world, local, enemy } = setup();
    const phase = (state: typeof world) =>
      advanceNpcCombat(
        state,
        {
          rules,
          definitions: game.catalog,
          systems: game.definition.systems,
          lifecycle: game.definition.lifecycle,
          progression: game.definition.progression,
          // C10d secondaries now use real projectile capabilities in this
          // complete NPC phase; retain the original beam/death assertions.
          combatGeometry: game.definition.combatGeometry,
        },
        new Set(state.entities.map(actor => actor.id))
      );
    const acquired = phase(world);
    expect(acquired.entities.find(actor => actor.id === local.id)).toMatchObject({
      navigation: { targetEntityId: enemy.id },
      combat: { alert: 'combat' },
    });
    const killed = phase(acquired);
    expect(killed.entities.some(actor => actor.id === enemy.id)).toBe(false);
    expect(killed.progression!.tallies.mercenary).toBe(0);
    expect(killed.lifecycle.systemStrength).toEqual(world.lifecycle.systemStrength); // Earth still has stations.
    // The notice is posted six ticks later, after the explosion frames.
    expect(killed.scheduledNotices.map(entry => entry.notice.code)).toContain('actor-destroyed');
    expect(killed.randomState).not.toBe(world.randomState);
  });
  it('player kills an ordinary opposing ship, applies Mercinary once and keeps captain stream', () => {
    const { world, enemy, catalog } = setup();
    // Accepted emission's response is represented by current player targeting.
    const targeted = parseWorldState({
      ...world,
      entities: world.entities.map(actor =>
        actor.id === enemy.id && actor.kind === 'npc-ship'
          ? { ...actor, navigation: { ...actor.navigation, targetEntityId: world.playerEntityId } }
          : actor
      ),
    });
    const prepare = (state: typeof world) =>
      prepareActorHit(
        state,
        enemy.id,
        { kind: 'player' },
        1,
        game.catalog.getWeaponDefinition(1)!,
        selectPlayerEntity(state).location.position,
        state.cameraZoom,
        rules,
        catalog,
        game.definition.systems,
        game.definition.lifecycle
      );
    const prepared = prepare(targeted)!;
    expect(prepared.result).toMatchObject({ tallyDelta: { mercenary: 1 } });
    const killed = applyLifecycleHit(targeted, prepared, catalog, game.definition.progression);
    expect(killed.progression!.tallies.mercenary).toBe(1);
    expect(killed.progression!.randomState).toBe(world.progression!.randomState);
    expect(prepare(killed)).toBeNull();
    expect(applyLifecycleHit(killed, null, catalog, game.definition.progression)).toBe(killed);
  });
  it('JSON save/reload preserves a real latched hit blame after retargeting', () => {
    const { store, world, local, catalog } = setup();
    const targeted = parseWorldState({
      ...world,
      entities: world.entities.map(actor =>
        actor.id === local.id && actor.kind === 'npc-ship'
          ? { ...actor, navigation: { ...actor.navigation, targetEntityId: world.playerEntityId } }
          : actor
      ),
    });
    // Find a deterministic world seed whose first blame draw is1, without
    // replacing the actual production hit policy or its stream adapter.
    const randomState = Array.from({ length: 100 }, (_, seed) => seed).find(
      seed =>
        resolveLifecycleHit({
          ...context(1),
          randomState: seed,
          actor: { ...context(1).actor, remainingStrength: 100 },
        }).blameDeath
    )!;
    const seeded = parseWorldState({ ...targeted, randomState });
    const prepared = prepareActorHit(
      seeded,
      local.id,
      { kind: 'player' },
      1,
      game.catalog.getWeaponDefinition(1)!,
      selectPlayerEntity(seeded).location.position,
      1,
      rules,
      catalog,
      game.definition.systems,
      game.definition.lifecycle
    )!;
    const hit = applyLifecycleHit(seeded, prepared, catalog, game.definition.progression);
    const retargeted = parseWorldState({
      ...hit,
      entities: hit.entities.map(actor =>
        actor.id === local.id && actor.kind === 'npc-ship'
          ? { ...actor, navigation: { ...actor.navigation, targetEntityId: enemyPlanet(hit) } }
          : actor
      ),
    });
    const snapshot = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot({ ...snapshot, world: retargeted });
    const saved = JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot()));
    store.getState().restoreSaveSnapshot(saved);
    expect(store.getState().world!.entities.find(actor => actor.id === local.id)).toMatchObject({
      combat: { blameDeath: true },
    });
    expect(store.getState().world).toEqual(retargeted);
  });
});

function enemyPlanet(world: ReturnType<typeof parseWorldState>): string {
  return world.entities.find(actor => actor.kind === 'planet')!.id;
}
