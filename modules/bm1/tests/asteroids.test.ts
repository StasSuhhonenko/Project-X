import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { advanceAsteroids, releaseAsteroid } from '@engine/features/asteroids/asteroids';
import { selectAsteroids } from '@engine/features/asteroids/asteroids-view';
import { assignSystemGovernments } from '@engine/features/governments/governments';
import { applyPopulationUpdate } from '@engine/features/production/production-state';
import { nextRandomInteger } from '@engine/random/seeded-random';
import { IDLE_PLAYER_CONTROLS } from '@engine/simulation/commands/player-controls';
import { applyStrengthUpdate } from '@engine/simulation/model/lifecycle-state';
import { selectPlayerEntity, type WorldState } from '@engine/simulation/model/world-state';
import { asteroids } from '../features/asteroids/asteroid-rules';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { sourceStageToWorld, worldToSourceStage } from '../world/source-geometry';

function setup(systemId = 5, scalePercent = 60) {
  const data = structuredClone(pack);
  const start = data.starts.find(row => row.id === 'earth-officer')!;
  start.player.systemId = systemId;
  start.player.resources.antimatter = 10000;
  const game = createGameModule(data, rules);
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  const world = store.getState().world!;
  const id = `${world.asteroids!.visitId}:0`;
  const populated: WorldState = {
    ...world,
    tick: world.tick + 1,
    asteroids: {
      ...world.asteroids!,
      nextSerial: 1,
      objects: [
        {
          id,
          position: { x: 30, y: 40 },
          scalePercent,
          artType: 2,
          spinDegreesPerTick: 3,
          ageTicks: 1,
          phase: 'drifting',
          harvestFrame: null,
          stagePosition: null,
        },
      ],
    },
  };
  store.getState().restoreSaveSnapshot({ ...store.getState().captureSaveSnapshot(), world: populated });
  return { game, store, world: store.getState().world!, id };
}
const standing = (world: WorldState, systemId = 5) =>
  world.lifecycle.systemStanding.find(row => row.systemId === systemId)!.value;
const ore = (world: WorldState) => selectPlayerEntity(world).inventory.resources.deuranium!;
const facts = (systemId = 5, speedPerFrame = -17, randomState = 1) => ({
  system: createGameModule(pack, rules).definition.systems.find(row => row.id === systemId)!,
  speedPerFrame,
  randomState,
  playerPosition: { x: 400, y: 600 },
  cameraZoom: 2,
});

describe('BM1 asteroid spawn and projection', () => {
  it.each([1, 2, 4])('projects a right-edge spawn back to (620,121) at zoom %s', cameraZoom => {
    const input = { ...facts(), cameraZoom };
    const seed = Array.from({ length: 50000 }, (_, index) => index * 65537).find(randomState => {
      let state = randomState;
      const draws = [3, 75, 3, 3, 450].map(bound => {
        const step = nextRandomInteger(state, bound);
        state = step.state;
        return step.value;
      });
      return draws[0] === 1 && draws[3] === 1 && draws[4] === 121;
    });
    expect(seed).toBeDefined();
    const result = asteroids.spawn({ ...input, randomState: seed! });
    expect(result.asteroid).not.toBeNull();
    expect(worldToSourceStage(result.asteroid!.position, input.playerPosition, cameraZoom)).toEqual({ x: 620, y: 121 });
  });
  it('rejects an asteroid injected into Earth during restore', () => {
    expect(() => setup(1)).toThrow();
  });
  it('rejects spin six while retaining the reachable spin-five boundary', () => {
    const attributes = { position: { x: 0, y: 0 }, scalePercent: 60, artType: 2, spinDegreesPerTick: 5 };
    expect(asteroids.acceptsAsteroid(attributes)).toBe(true);
    expect(asteroids.acceptsAsteroid({ ...attributes, spinDegreesPerTick: 6 })).toBe(false);
  });
  it('declares all nine fields', () => {
    expect(
      pack.systems
        .filter(row => row.planet.hasAsteroids)
        .map(row => row.id)
        .sort((a, b) => a - b)
    ).toEqual([5, 9, 24, 27, 28, 33, 42, 45, 50]);
  });

  it.each([0, 1, -0])('makes no draw when speed is %s', speed => {
    const input = facts(5, speed);
    expect(asteroids.spawn(input)).toEqual({ randomState: input.randomState, asteroid: null });
  });

  it('makes no draw outside an asteroid system even while flying forward', () => {
    const input = facts(1, -100);
    expect(asteroids.spawn(input)).toEqual({ randomState: input.randomState, asteroid: null });
  });

  it('does no spawn, bounds or state-publication work in an empty non-asteroid system', () => {
    const spawn = vi.fn(asteroids.spawn);
    const outsideBounds = vi.fn(asteroids.outsideBounds);
    const { game, store } = setup();
    store.getState().selectDestination({ destinationSystemId: 1 });
    const world = store.getState().travelToSelectedDestination()!;
    const empty = { ...world, asteroids: { ...world.asteroids!, objects: [] } };
    expect(
      advanceAsteroids(
        empty,
        { ...game.rules, asteroids: { ...asteroids, spawn, outsideBounds } },
        game.definition.systems
      )
    ).toBe(empty);
    expect(spawn).not.toHaveBeenCalled();
    expect(outsideBounds).not.toHaveBeenCalled();
  });

  it.each([-1, -10, -16, -17, -100])('matches the source chance and exact six-draw order at speed %s', speed => {
    const input = facts(5, speed);
    const seenEdges = new Set<number>();
    // Broad deterministic seeds cover every edge and both spawn-test outcomes.
    Array.from({ length: 250 }, (_, index) => index * 16000001).forEach(seed => {
      let state = seed;
      const draw = (bound: number) => {
        const step = nextRandomInteger(state, bound);
        state = step.state;
        return step.value;
      };
      const spawned = draw(Math.max(3, 20 - Math.abs(speed))) === 1;
      if (!spawned) {
        expect(asteroids.spawn({ ...input, randomState: seed })).toEqual({ randomState: state, asteroid: null });
        return;
      }
      const scalePercent = draw(75) + 26;
      const artType = draw(3) + 1;
      const edge = draw(3);
      seenEdges.add(edge);
      const coordinate = draw(edge === 0 ? 600 : 450);
      const stage = edge === 0 ? { x: coordinate, y: -50 } : { x: edge === 1 ? 620 : -50, y: coordinate };
      const spinDegreesPerTick = draw(5) + 1;
      expect(asteroids.spawn({ ...input, randomState: seed })).toEqual({
        randomState: state,
        asteroid: {
          scalePercent,
          artType,
          spinDegreesPerTick,
          position: sourceStageToWorld(stage, input.playerPosition, input.cameraZoom),
        },
      });
    });
    expect([...seenEdges].sort()).toEqual([0, 1, 2]);
  });

  it.each([
    [800, 650, false],
    [-200, -200, false],
    [800.01, 0, true],
    [-200.01, 0, true],
    [0, 650.01, true],
    [0, -200.01, true],
  ])('culls source projection (%s,%s) = %s', (x, y, outside) => {
    const camera = { playerPosition: { x: 250, y: 350 }, cameraZoom: 4 };
    expect(
      asteroids.outsideBounds({
        ...camera,
        position: sourceStageToWorld({ x: Number(x), y: Number(y) }, camera.playerPosition, camera.cameraZoom),
      })
    ).toBe(outside);
  });

  it('reads the post-movement speed in the equipped tick path', () => {
    const spawn = vi.fn(asteroids.spawn);
    const data = structuredClone(pack);
    data.starts.find(row => row.id === 'earth-officer')!.player.systemId = 5;
    const game = createGameModule(data, { ...rules, asteroids: { ...asteroids, spawn } });
    const store = createAppStore(game);
    store.getState().startGame('earth-officer');
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, accelerate: true });
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(spawn.mock.calls[0]![0].speedPerFrame).toBe(
      selectPlayerEntity(store.getState().world!).motion.speedPerFrame
    );
    expect(spawn.mock.calls[0]![0].speedPerFrame).toBeLessThan(0);
  });
});

describe('BM1 asteroid releases', () => {
  it('rejects harvest frame 15 at the visit entry tick', () => {
    const { store, world } = setup();
    const saved = store.getState().captureSaveSnapshot();
    const playerPosition = selectPlayerEntity(world).location.position;
    const impossible = {
      ...world,
      tick: world.asteroids!.enteredTick,
      asteroids: {
        ...world.asteroids!,
        objects: world.asteroids!.objects.map(object => ({
          ...object,
          ageTicks: 0,
          phase: 'harvesting' as const,
          harvestFrame: 15,
          stagePosition: worldToSourceStage(object.position, playerPosition, world.cameraZoom),
        })),
      },
    };
    const before = store.getState();
    expect(() => before.restoreSaveSnapshot({ ...saved, world: impossible })).toThrow();
    expect(store.getState()).toBe(before);
  });
  it('saves and exposes the source-stage harvest position through movement and zoom', () => {
    const { game, world, id } = setup();
    const playerPosition = selectPlayerEntity(world).location.position;
    const stagePosition = { x: 620, y: 121 };
    const positioned = {
      ...world,
      cameraZoom: 2,
      asteroids: {
        ...world.asteroids!,
        objects: world.asteroids!.objects.map(object => ({
          ...object,
          position: sourceStageToWorld(stagePosition, playerPosition, 2),
        })),
      },
    };
    expect(selectAsteroids(positioned)![0]!.stagePosition).toBeNull();
    const released = releaseAsteroid(positioned, game, id);
    expect(selectAsteroids(released)![0]!.stagePosition).toEqual(stagePosition);
    const movedPosition = { x: 900, y: 800 };
    const advanced = advanceAsteroids(
      {
        ...released,
        tick: released.tick + 1,
        cameraZoom: 4,
        entities: released.entities.map(entity =>
          entity.kind === 'player-ship'
            ? { ...entity, location: { ...entity.location, position: movedPosition } }
            : entity
        ),
      },
      game.rules,
      game.definition.systems
    );
    expect(selectAsteroids(advanced)![0]!.stagePosition).toEqual(stagePosition);
    expect(worldToSourceStage(advanced.asteroids!.objects[0]!.position, movedPosition, 4)).toEqual(stagePosition);
  });
  it.each([
    { scalePercent: 25 },
    { scalePercent: 101 },
    { artType: 4 },
    { spinDegreesPerTick: 0 },
    { spinDegreesPerTick: 6 },
    { spinDegreesPerTick: 7 },
  ])('rejects saved asteroid attributes outside source ranges: %j', attributes => {
    const { store, world } = setup();
    const save = store.getState().captureSaveSnapshot();
    const invalid = {
      ...world,
      asteroids: {
        ...world.asteroids!,
        objects: world.asteroids!.objects.map(object => ({ ...object, ...attributes })),
      },
    };
    const before = store.getState();
    expect(() => store.getState().restoreSaveSnapshot({ ...save, world: invalid })).toThrow();
    expect(store.getState()).toBe(before);
  });
  it('refuses oversized asteroids on every click without latching', () => {
    const { game, world, id } = setup(5, 76);
    const first = releaseAsteroid(world, game, id);
    const second = releaseAsteroid(first, game, id);
    expect(second.asteroids!.objects[0]!.phase).toBe('drifting');
    expect(selectPlayerEntity(second).feedback.notice!.message).toBe('Unable to transport such a large mass...');
    expect(selectPlayerEntity(second).feedback.notice!.sequence).toBe(
      selectPlayerEntity(first).feedback.notice!.sequence + 1
    );
    expect(ore(second)).toBe(ore(world));
  });

  it('latches a full hold permanently even after goods are removed', () => {
    const { game, world, id } = setup();
    const player = selectPlayerEntity(world);
    const capacity = game.catalog.getShipDefinition(player.definitionId)!.cargoCapacity;
    const full = {
      ...world,
      entities: world.entities.map(entity =>
        entity === player
          ? { ...player, inventory: { ...player.inventory, cargo: [{ slot: 0, goodsId: 'food', tons: capacity }] } }
          : entity
      ),
    };
    const latched = releaseAsteroid(full, game, id);
    expect(latched.asteroids!.objects[0]!.phase).toBe('latched');
    expect(selectPlayerEntity(latched).feedback.notice!.message).toBe('Cargo hold is full...unable to transport.');
    const empty = {
      ...latched,
      entities: latched.entities.map(entity =>
        entity.kind === 'player-ship' ? { ...entity, inventory: { ...entity.inventory, cargo: [] } } : entity
      ),
    };
    expect(releaseAsteroid(empty, game, id)).toBe(empty);
    expect(ore(empty)).toBe(ore(world));
  });

  it.each([26, 60, 75])('harvests floor(scale/10) at scale %s without filling goods space', scale => {
    const { game, world, id } = setup(5, scale);
    const harvested = releaseAsteroid(world, game, id);
    expect(ore(harvested) - ore(world)).toBe(Math.floor(scale / 10));
    expect(selectPlayerEntity(harvested).inventory.cargo).toEqual(selectPlayerEntity(world).inventory.cargo);
    expect(selectPlayerEntity(harvested).feedback.notice!.message).toBe(
      `You transport ${Math.floor(scale / 10)} tons of deuranium aboard.`
    );
    expect(standing(harvested)).toBe(standing(world) - 1);
    expect(releaseAsteroid(harvested, game, id)).toBe(harvested);
    expect(releaseAsteroid(harvested, game, 'missing')).toBe(harvested);
  });

  it('caps the resource gain at free goods space', () => {
    const { game, world, id } = setup();
    const player = selectPlayerEntity(world);
    const capacity = game.catalog.getShipDefinition(player.definitionId)!.cargoCapacity;
    const almostFull = {
      ...world,
      entities: world.entities.map(entity =>
        entity === player
          ? { ...player, inventory: { ...player.inventory, cargo: [{ slot: 0, goodsId: 'food', tons: capacity - 1 }] } }
          : entity
      ),
    };
    expect(ore(releaseAsteroid(almostFull, game, id)) - ore(world)).toBe(1);
  });

  it.each([
    { strength: 1, population: 0, government: 1, pass: false, delta: -1 },
    { strength: 0, population: 1, government: 1, pass: false, delta: -1 },
    { strength: 0, population: 0, government: 1, pass: false, delta: 0 },
    { strength: -1, population: -1, government: 1, pass: false, delta: 0 },
    { strength: 1, population: 1, government: 16, pass: false, delta: 0 },
    { strength: 1, population: 1, government: 1, pass: true, delta: 0 },
  ])('reads live owners for mining standing: %j', row => {
    const { game, world, id } = setup();
    let current = assignSystemGovernments(world, game, [{ systemId: 5, governmentId: row.government }]);
    current = {
      ...current,
      lifecycle: applyStrengthUpdate(current.lifecycle, 5, 'set', row.strength),
      production: applyPopulationUpdate(current.production, 5, 'set', row.population),
      entities: current.entities.map(entity =>
        entity.kind === 'player-ship'
          ? { ...entity, equipment: { ...entity.equipment!, technologyWeaponIds: row.pass ? [33] : [] } }
          : entity
      ),
    };
    const harvested = releaseAsteroid(current, game, id);
    expect(standing(harvested) - standing(current)).toBe(row.delta);
  });

  it('restores mid-harvest and removes at frame 16 thirteen ticks after release without repeating gain', () => {
    const { store, world, id, game } = setup();
    store.getState().releaseAsteroid(id);
    expect(selectAsteroids(store.getState().world)![0]!.harvestFrame).toBe(3);
    const saved = JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot()));
    store.getState().restoreSaveSnapshot(saved);
    expect(store.getState().releaseAsteroid(id)).toBe(false);
    let current = store.getState().world!;
    Array.from({ length: 12 }).forEach(() => {
      current = advanceAsteroids({ ...current, tick: current.tick + 1 }, game.rules, game.definition.systems);
    });
    expect(selectAsteroids(current)![0]).toMatchObject({ harvestFrame: 15, rotationDegrees: 3 });
    current = advanceAsteroids({ ...current, tick: current.tick + 1 }, game.rules, game.definition.systems);
    expect(current.asteroids!.objects).toEqual([]);
    expect(ore(current) - ore(world)).toBe(6);
  });

  it('clears on travel and rejects a previous visit id after returning', () => {
    const { store, id } = setup();
    store.getState().selectDestination({ destinationSystemId: 1 });
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(arrival).not.toBeNull();
    expect(arrival.asteroids!.objects).toEqual([]);
    store.getState().finishTravel(arrival);
    store.getState().selectDestination({ destinationSystemId: 5 });
    const returned = store.getState().travelToSelectedDestination()!;
    store.getState().finishTravel(returned);
    const state = store.getState();
    expect(state.releaseAsteroid(id)).toBe(false);
    expect(store.getState()).toBe(state);
    expect(returned.asteroids!.visitId).not.toBe(id.slice(0, id.lastIndexOf(':')));
  });
});
