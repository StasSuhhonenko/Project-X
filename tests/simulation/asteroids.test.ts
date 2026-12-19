import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules as demoRules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import type { SystemDefinition } from '../../src/content/schemas/game-module';
import { createAsteroidIntents } from '../../src/features/asteroids/asteroid-intent';
import type { AsteroidRules } from '../../src/features/asteroids/asteroid-rules';
import { advanceAsteroids, releaseAsteroid } from '../../src/features/asteroids/asteroids';
import { selectAsteroids } from '../../src/features/asteroids/asteroids-view';
import { nextRandomInteger } from '../../src/random/seeded-random';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import type { GameRules } from '../../src/simulation/contracts/game-rules';
import { advanceWorld } from '../../src/simulation/features/advance-world';
import { commitPlayerDurability } from '../../src/simulation/features/destruction';
import { selectPlayerEntity, type WorldState } from '../../src/simulation/model/world-state';

const policy: AsteroidRules = {
  worldToStage: ({ position, playerPosition, cameraZoom }) => ({
    x: (position.x - playerPosition.x) / cameraZoom,
    y: (position.y - playerPosition.y) / cameraZoom,
  }),
  stageToWorld: ({ stagePosition, playerPosition, cameraZoom }) => ({
    x: playerPosition.x + stagePosition.x * cameraZoom,
    y: playerPosition.y + stagePosition.y * cameraZoom,
  }),
  canSpawn: () => true,
  harvestStartFrame: 8,
  harvestDurationTicks: 4,
  acceptsAsteroid: asteroid => asteroid.artType === 9,
  spawn: facts => ({ randomState: facts.randomState, asteroid: null }),
  outsideBounds: facts => Math.abs(facts.position.x - facts.playerPosition.x) > 500,
  resolveRelease: () => ({
    kind: 'harvest',
    resourceId: 'credits',
    gain: 2,
    standingDelta: 0,
    notice: { code: 'mineral-collected', message: 'Collected mineral.' },
  }),
};
function setup(asteroids: AsteroidRules = policy) {
  const game = createGameModule(demo, { ...demoRules, asteroids });
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  return { game, store, world: store.getState().world! };
}
function withRock(world: WorldState, x = selectPlayerEntity(world).location.position.x + 10): WorldState {
  return {
    ...world,
    tick: Math.max(world.tick, world.asteroids!.enteredTick + 1),
    asteroids: {
      ...world.asteroids!,
      nextSerial: 1,
      objects: [
        {
          id: `${world.asteroids!.visitId}:0`,
          position: { x, y: 50 },
          scalePercent: 12,
          artType: 9,
          spinDegreesPerTick: 2,
          ageTicks: 1,
          phase: 'drifting',
          harvestFrame: null,
          stagePosition: null,
        },
      ],
    },
  };
}

describe('optional asteroid field with independent mineral content', () => {
  it('requires explicit system declarations in the tick contract', () => {
    expectTypeOf(advanceAsteroids).parameters.toEqualTypeOf<[WorldState, GameRules, readonly SystemDefinition[]]>();
  });
  it('settles an ordinary immediate lifecycle hit before the asteroid spawn consumes the stream', () => {
    const spawn: AsteroidRules['spawn'] = facts => ({
      randomState: nextRandomInteger(facts.randomState, 11).state,
      asteroid: { position: facts.playerPosition, artType: 9, scalePercent: 12, spinDegreesPerTick: 2 },
    });
    const game = createGameModule(demo, { ...demoRules, asteroids: { ...policy, spawn } });
    const store = createAppStore(game);
    store.getState().startGame('lifecycle-survey');
    const initial = store.getState().world!;
    const station = initial.entities.find(entity => entity.kind === 'station' && entity.stationId === 'lumen-array')!;
    if (station.kind !== 'station') throw Error('Fixture requires the station.');
    const ordinary: WorldState = {
      ...initial,
      selectedTargetEntityId: station.id,
      entities: initial.entities.map(entity =>
        entity.kind === 'player-ship'
          ? {
              ...entity,
              equipment: null,
              armament: { ...entity.armament, weaponDefinitionId: 101, cooldownRemainingFrames: 0 },
              location: { ...entity.location, position: station.location.position },
            }
          : entity
      ),
    };
    const settled = advanceWorld({
      world: ordinary,
      rules: game.rules,
      definitions: game.catalog,
      systems: game.definition.systems,
      lifecycle: game.definition.lifecycle,
      progression: game.definition.progression,
      combatGeometry: game.definition.combatGeometry,
      zoomLevels: game.definition.gameplayZoomLevels,
      controls: { ...IDLE_PLAYER_CONTROLS, firePrimary: true },
    });
    const hit = settled.entities.find(entity => entity.id === station.id);
    expect(selectPlayerEntity(settled).armament.shotSequence).toBe(1);
    expect(hit?.kind === 'station' ? hit.combat!.strength : Infinity).toBeLessThan(station.combat!.strength);
    expect(settled.asteroids!.objects).toHaveLength(1);
  });

  it.each([
    'counter',
    'serial-age',
    'serial-age-combination',
    'simultaneous-births',
    'harvest-time',
    'harvest-position',
    'huge-stage',
    'nonfinite-stage',
  ])('rejects impossible elapsed-visit state: %s', invalid => {
    const { store, world } = setup();
    const base = { ...store.getState().captureSaveSnapshot(), world: withRock(world) };
    const saved = JSON.parse(JSON.stringify(base));
    const state = saved.world.asteroids;
    const asteroid = state.objects[0];
    if (invalid === 'counter') state.nextSerial = 2;
    if (invalid === 'serial-age') {
      state.nextSerial = 1;
      asteroid.ageTicks = 0;
    }
    if (invalid === 'serial-age-combination') {
      saved.world.tick = 2;
      state.nextSerial = 2;
      asteroid.id = `${state.visitId}:1`;
      asteroid.ageTicks = 2;
    }
    if (invalid === 'simultaneous-births') {
      saved.world.tick = 2;
      state.nextSerial = 2;
      state.objects.push({ ...asteroid, id: `${state.visitId}:1` });
    }
    if (invalid.startsWith('harvest') || invalid.endsWith('stage')) {
      asteroid.phase = 'harvesting';
      asteroid.harvestFrame = policy.harvestStartFrame;
      asteroid.stagePosition = policy.worldToStage({
        position: asteroid.position,
        playerPosition: selectPlayerEntity(base.world).location.position,
        cameraZoom: saved.world.cameraZoom,
      });
    }
    if (invalid === 'harvest-time') asteroid.harvestFrame++;
    if (invalid === 'harvest-position') asteroid.position.x++;
    if (invalid === 'huge-stage') {
      asteroid.stagePosition.x = 1e308;
      asteroid.position.x = 1e308;
    }
    if (invalid === 'nonfinite-stage') asteroid.stagePosition.x = Infinity;
    const before = store.getState();
    expect(() => before.restoreSaveSnapshot(saved)).toThrow();
    expect(store.getState()).toBe(before);
  });

  it.each([
    { randomState: -1, asteroid: null },
    { randomState: 1.5, asteroid: null },
    {
      randomState: 2,
      asteroid: { position: { x: Infinity, y: 0 }, scalePercent: 12, artType: 9, spinDegreesPerTick: 2 },
    },
    { randomState: 2, asteroid: { position: { x: 0, y: 0 }, scalePercent: -1, artType: 9, spinDegreesPerTick: 2 } },
    { randomState: 2, asteroid: { position: { x: 0, y: 0 }, scalePercent: 12, artType: 9.5, spinDegreesPerTick: 2 } },
    { randomState: 2, asteroid: { position: { x: 0, y: 0 }, scalePercent: 12, artType: 9, spinDegreesPerTick: NaN } },
  ])('rejects malformed spawn/draw output in production: %j', async output => {
    const { game, world } = setup({ ...policy, acceptsAsteroid: () => true, spawn: () => output });
    vi.stubEnv('DEV', false);
    vi.resetModules();
    try {
      const production = await import('../../src/features/asteroids/asteroids');
      expect(() => production.advanceAsteroids(world, game.rules, game.definition.systems)).toThrow();
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
  it('allocates ordered visit identities and continues the single world stream when spawning', () => {
    const spawn: AsteroidRules['spawn'] = facts => ({
      randomState: nextRandomInteger(facts.randomState, 11).state,
      asteroid: { position: facts.playerPosition, artType: 9, scalePercent: 12, spinDegreesPerTick: 2 },
    });
    const { game, world } = setup({ ...policy, spawn });
    const first = advanceAsteroids({ ...world, tick: 1 }, game.rules, game.definition.systems);
    expect(first.randomState).toBe(nextRandomInteger(world.randomState, 11).state);
    expect(selectAsteroids(first)).toEqual([
      {
        id: `${world.asteroids!.visitId}:0`,
        position: selectPlayerEntity(first).location.position,
        artType: 9,
        scalePercent: 12,
        rotationDegrees: 2,
        phase: 'drifting',
        harvestFrame: null,
        stagePosition: null,
      },
    ]);
    const second = advanceAsteroids({ ...first, tick: 2 }, game.rules, game.definition.systems);
    expect(second.randomState).toBe(nextRandomInteger(first.randomState, 11).state);
    expect(second.asteroids!.nextSerial).toBe(2);
    expect(second.asteroids!.objects.map(object => object.id)).toEqual([
      `${world.asteroids!.visitId}:0`,
      `${world.asteroids!.visitId}:1`,
    ]);
  });
  it('retains validated timing independently of caller mutations', () => {
    const input = { ...policy };
    const { game } = setup(input);
    input.harvestDurationTicks = 99;
    expect(game.rules.asteroids!.harvestDurationTicks).toBe(4);
    expect(game.rules.asteroids).not.toBe(input);
  });
  it.each([0, -1, 0.5, Infinity, Number.MAX_SAFE_INTEGER])('rejects invalid declared harvest duration %s', duration => {
    expect(() => setup({ ...policy, harvestDurationTicks: duration })).toThrow();
  });
  it('passes post-movement speed to the ordinary tick path and preserves empty field identity', () => {
    const spawn = vi.fn(policy.spawn);
    const { game, world } = setup({ ...policy, spawn });
    const unequipped: WorldState = {
      ...world,
      entities: world.entities.map(entity => {
        if (entity.kind !== 'player-ship') return entity;
        return { ...entity, equipment: null };
      }),
    };
    const next = advanceWorld({
      world: unequipped,
      rules: game.rules,
      definitions: game.catalog,
      systems: game.definition.systems,
      zoomLevels: game.definition.gameplayZoomLevels,
      controls: { ...IDLE_PLAYER_CONTROLS, accelerate: true },
    });
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(spawn.mock.calls[0]![0].speedPerFrame).toBe(selectPlayerEntity(next).motion.speedPerFrame);
    expect(spawn.mock.calls[0]![0].speedPerFrame).toBeLessThan(0);
    expect(advanceAsteroids(world, game.rules, game.definition.systems)).toBe(world);
  });
  it('leaves demo world/save/stream untouched and rejects an asteroid command', () => {
    const game = createGameModule(demo, demoRules);
    const store = createAppStore(game);
    store.getState().startGame('surveyor');
    const before = store.getState().world!;
    expect(advanceAsteroids(before, demoRules, game.definition.systems)).toBe(before);
    expect(store.getState().releaseAsteroid('foreign')).toBe(false);
    expect(before).not.toHaveProperty('asteroids');
    expect(store.getState().captureSaveSnapshot().world).not.toHaveProperty('asteroids');
    expect(selectAsteroids(before)).toBeNull();
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(store.getState().world!.randomState).toBe(before.randomState);
    expect(store.getState().world).not.toHaveProperty('asteroids');
  });

  it('advances spin, keeps world position, and checks culling on alternating actor frames', () => {
    const { game, world } = setup();
    const rock = withRock(world);
    const first = advanceAsteroids(rock, game.rules, game.definition.systems);
    expect(selectAsteroids(first)![0]).toMatchObject({
      rotationDegrees: 4,
      position: rock.asteroids!.objects[0]!.position,
    });
    const player = selectPlayerEntity(first);
    const moved = {
      ...first,
      entities: first.entities.map(entity =>
        entity === player
          ? {
              ...player,
              location: {
                ...player.location,
                position: { x: player.location.position.x + 20, y: player.location.position.y + 20 },
              },
            }
          : entity
      ),
    };
    expect(advanceAsteroids(moved, game.rules, game.definition.systems).asteroids!.objects[0]!.position).toEqual(
      first.asteroids!.objects[0]!.position
    );
    const outside = {
      ...first,
      asteroids: {
        ...first.asteroids!,
        objects: first.asteroids!.objects.map(object => ({
          ...object,
          ageTicks: object.ageTicks + 1,
          position: { x: selectPlayerEntity(first).location.position.x + 600, y: 50 },
        })),
      },
    };
    const second = advanceAsteroids(outside, game.rules, game.definition.systems);
    expect(second.asteroids!.objects).toHaveLength(1);
    const third = advanceAsteroids(second, game.rules, game.definition.systems);
    expect(third.asteroids!.objects).toHaveLength(0);
    expect(releaseAsteroid(third, game, rock.asteroids!.objects[0]!.id)).toBe(third);
  });

  it('publishes the gain, notice and phase atomically and restores without a second harvest', () => {
    const { store, world } = setup();
    const saved = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot({ ...saved, world: withRock(world) });
    const before = selectPlayerEntity(store.getState().world!).inventory.resources.credits!;
    const published = vi.fn();
    const stop = store.subscribe(published);
    const id = store.getState().world!.asteroids!.objects[0]!.id;
    expect(store.getState().releaseAsteroid(id)).toBe(true);
    expect(published).toHaveBeenCalledTimes(1);
    expect(selectPlayerEntity(store.getState().world!).inventory.resources.credits).toBe(before + 2);
    expect(selectAsteroids(store.getState().world)![0]!.harvestFrame).toBe(8);
    const mid = JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot()));
    store.getState().restoreSaveSnapshot(mid);
    expect(store.getState().world).toEqual(mid.world);
    expect(store.getState().releaseAsteroid(id)).toBe(false);
    const frozenRotation = selectAsteroids(store.getState().world)![0]!.rotationDegrees;
    Array.from({ length: 3 }).forEach(() => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
    expect(selectAsteroids(store.getState().world)![0]).toMatchObject({
      harvestFrame: 11,
      rotationDegrees: frozenRotation,
    });
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(selectAsteroids(store.getState().world)).toEqual([]);
    expect(selectPlayerEntity(store.getState().world!).inventory.resources.credits).toBe(before + 2);
    stop();
  });

  it('freezes camera offset during movement and zoom changes', () => {
    const { game, world } = setup();
    const rock = withRock(world);
    const harvesting = releaseAsteroid(rock, game, rock.asteroids!.objects[0]!.id);
    const player = selectPlayerEntity(harvesting);
    const moving = {
      ...harvesting,
      cameraZoom: 4,
      entities: harvesting.entities.map(entity =>
        entity === player ? { ...player, location: { ...player.location, position: { x: 900, y: 800 } } } : entity
      ),
    };
    const advanced = advanceAsteroids(moving, game.rules, game.definition.systems);
    const asteroid = advanced.asteroids!.objects[0]!;
    expect(asteroid.position).toEqual({
      x: 900 + asteroid.stagePosition!.x * 4,
      y: 800 + asteroid.stagePosition!.y * 4,
    });
  });

  it('rejects invalid policy output without any publication or debit', () => {
    const { store, world } = setup({
      ...policy,
      resolveRelease: () => ({
        kind: 'harvest',
        resourceId: 'undeclared',
        gain: 2,
        standingDelta: 0,
        notice: { code: 'mineral', message: 'Collected.' },
      }),
    });
    store.getState().restoreSaveSnapshot({ ...store.getState().captureSaveSnapshot(), world: withRock(world) });
    const before = store.getState();
    expect(() => before.releaseAsteroid(before.world!.asteroids!.objects[0]!.id)).toThrow();
    expect(store.getState()).toBe(before);
  });

  it.each(['missing', 'duplicates', 'phase', 'age', 'serial', 'visit', 'attributes', 'expired'])(
    'rejects malformed restore: %s',
    invalid => {
      const { store, world } = setup();
      const save = JSON.parse(JSON.stringify({ ...store.getState().captureSaveSnapshot(), world: withRock(world) }));
      const state = save.world.asteroids;
      if (invalid === 'missing') delete save.world.asteroids;
      if (invalid === 'duplicates') state.objects.push(state.objects[0]);
      if (invalid === 'phase') state.objects[0].phase = 'harvesting';
      if (invalid === 'age') state.objects[0].ageTicks = save.world.tick + 1;
      if (invalid === 'serial') state.nextSerial = 0;
      if (invalid === 'visit') state.visitId = 'previous';
      if (invalid === 'attributes') state.objects[0].artType = 1;
      if (invalid === 'expired')
        Object.assign(state.objects[0], { phase: 'harvesting', harvestFrame: 12, stagePosition: { x: 0, y: 0 } });
      const before = store.getState();
      expect(() => store.getState().restoreSaveSnapshot(save)).toThrow();
      expect(store.getState()).toBe(before);
    }
  );

  it('clears on death and restart and refuses stale session and busy callbacks', () => {
    const { store, world } = setup();
    store.getState().restoreSaveSnapshot({ ...store.getState().captureSaveSnapshot(), world: withRock(world) });
    const id = store.getState().world!.asteroids!.objects[0]!.id;
    const busy = createAsteroidIntents(store, store.getState().sessionRevision, () => true);
    expect(busy.onRelease(id)).toBe(false);
    const stale = createAsteroidIntents(store, store.getState().sessionRevision, () => false);
    const before = store.getState().world!;
    expect(commitPlayerDurability(before, { hull: 0, shields: 0 }).asteroids!.objects).toEqual([]);
    store.getState().restartGame();
    expect(store.getState().world!.asteroids!.objects).toEqual([]);
    expect(stale.onRelease(id)).toBe(false);
  });
});
