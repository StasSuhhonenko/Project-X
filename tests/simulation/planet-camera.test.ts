/** Independent content verifies planet ownership and camera geometry together. */
import { describe, expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import spatial from '../../modules/demo/renderer-fixtures/pixi-spatial.json';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { GameModuleSchema } from '../../src/content/schemas/game-module';
import { PixiSpatialConfigurationSchema } from '../../src/rendering/pixi/configuration';
import { worldToScreen } from '../../src/rendering/shared/world-camera';
import { createStartingWorld } from '../../src/simulation/model/world-construction';
import { selectPlayerMovementState, WorldStateSchema } from '../../src/simulation/model/world-state';
import { rules } from '../fixtures/quiet-demo-rules';

describe('starting planet and camera', () => {
  it('keeps the planet fixed while the tracked player moves, and restarts cleanly', () => {
    const store = createAppStore(createGameModule(demo, rules));
    store.getState().startGame('surveyor');
    const initial = store.getState().world!;
    const planet = initial.entities.find(entity => entity.kind === 'planet')!;
    expect(planet).toMatchObject({ id: 'entity-2', location: { systemId: 1, position: { x: 160, y: -90 } } });
    expect(initial.nextEntitySequence).toBe(4);
    const station = initial.entities.find(entity => entity.kind === 'station')!;
    expect(station).toMatchObject({
      id: 'entity-3',
      stationId: 'quiet-observatory',
      definitionId: 2,
      location: { systemId: 1, position: { x: 400, y: -210 }, rotationDegrees: 15 },
    });
    expect(Object.isFrozen(planet.location.position)).toBe(true);
    expect(Object.isFrozen(station.location.position)).toBe(true);
    store.getState().advanceWorld({ accelerate: true, decelerate: false, turnLeft: false, turnRight: true });
    const moved = store.getState().world!;
    expect(moved.entities.find(entity => entity.kind === 'planet')).toBe(planet);
    expect(moved.entities.find(entity => entity.kind === 'station')).toBe(station);
    const player = selectPlayerMovementState(moved);
    const shipScreen = worldToScreen(player.position, player.position, demo.viewport);
    const planetScreen = worldToScreen(planet.location.position, player.position, demo.viewport);
    expect(shipScreen).toEqual({ x: 360, y: 240 });
    expect(planetScreen.x - shipScreen.x).toBeCloseTo(160 - player.position.x);
    expect(planetScreen.y - shipScreen.y).toBeCloseTo(-90 - player.position.y);
    const stationScreen = worldToScreen(station.location.position, player.position, demo.viewport);
    expect(stationScreen.x - planetScreen.x).toBeCloseTo(240);
    expect(stationScreen.y - planetScreen.y).toBeCloseTo(-120);
    store.getState().returnToMenu();
    expect(store.getState().world).toBeNull();
    store.getState().startGame('surveyor');
    expect(store.getState().world).toEqual(initial);
    expect(store.getState().world!.entities[1]).not.toBe(planet);
    expect(store.getState().world!.entities[2]).not.toBe(station);
  });

  it('rejects invalid placements and inconsistent system identity', () => {
    const invalid = structuredClone(demo);
    invalid.systems[0]!.planet.placement.position.x = Infinity;
    expect(GameModuleSchema.safeParse(invalid).success).toBe(false);
    expect(() =>
      createStartingWorld({
        initialDate: demo.calendar.initialDate,
        player: demo.starts[0]!.player,
        system: demo.systems[1],
      })
    ).toThrow('must match');
    const world = createStartingWorld({
      initialDate: demo.calendar.initialDate,
      player: demo.starts[0]!.player,
      system: demo.systems[0],
    });
    expect(WorldStateSchema.safeParse({ ...world, playerEntityId: 'entity-2' }).success).toBe(false);
    expect(WorldStateSchema.safeParse({ ...world, entities: [...world.entities, world.entities[1]] }).success).toBe(
      false
    );
    expect(WorldStateSchema.safeParse({ ...world, entities: [...world.entities, world.entities[2]] }).success).toBe(
      false
    );
    const foreignStation = structuredClone(world) as unknown as {
      entities: Array<{ kind: string; location: { systemId: number } }>;
    };
    const station = foreignStation.entities.find(entity => entity.kind === 'station')!;
    station.location.systemId = demo.systems[1]!.id;
    expect(WorldStateSchema.safeParse(foreignStation).success).toBe(false);
  });

  it('tracks an authored screen anchor without changing world distances', () => {
    const viewport = { ...demo.viewport, cameraAnchor: { x: 220, y: 180 } };
    expect(PixiSpatialConfigurationSchema.safeParse({ ...spatial, viewport }).success).toBe(true);
    expect(worldToScreen({ x: 160, y: -90 }, { x: 10, y: 20 }, viewport)).toEqual({ x: 370, y: 70 });
    expect(worldToScreen({ x: 10, y: 20 }, { x: 10, y: 20 }, viewport)).toEqual(viewport.cameraAnchor);
  });

  it('separates a zoom pivot from the followed player anchor', () => {
    const viewport = {
      width: 600,
      height: 450,
      cameraAnchor: { x: 298.6, y: 195.5 },
      zoom: { pivot: { x: 298, y: 195 } },
    };
    expect(PixiSpatialConfigurationSchema.safeParse({ ...spatial, viewport }).success).toBe(true);
    const planet = { x: -6.8, y: 14.35 };
    expect(worldToScreen(planet, { x: 0, y: 0 }, viewport, 1)).toEqual({ x: 291.8, y: 209.85 });
    expect(worldToScreen(planet, { x: 0, y: 0 }, viewport, 2).x).toBeCloseTo(294.9);
    expect(worldToScreen(planet, { x: 0, y: 0 }, viewport, 2).y).toBeCloseTo(202.425);
    expect(worldToScreen(planet, { x: 10, y: 0 }, viewport, 2).x).toBeCloseTo(289.9);
    expect(worldToScreen(planet, { x: 0, y: 0 }, viewport, 4).x).toBeCloseTo(296.45);
  });

  it('rejects zoom levels that are unordered, duplicated or have an off-screen pivot', () => {
    const withZoom = (levels: number[]) => ({ ...demo, gameplayZoomLevels: levels });
    expect(GameModuleSchema.safeParse(withZoom([1, 2, 4])).success).toBe(true);
    expect(GameModuleSchema.safeParse(withZoom([2, 4])).success).toBe(false);
    expect(GameModuleSchema.safeParse(withZoom([1, 2, 2])).success).toBe(false);
    expect(GameModuleSchema.safeParse(withZoom([1, 4, 2])).success).toBe(false);
    expect(
      PixiSpatialConfigurationSchema.safeParse({
        ...spatial,
        viewport: { ...spatial.viewport, zoom: { pivot: { x: 1000, y: 200 } } },
      }).success
    ).toBe(false);
  });
});
