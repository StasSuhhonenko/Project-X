/** Camera-inverse target picking is independent of Pixi and browser events. */
import { describe, expect, it } from 'vitest';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { pickWorldTarget } from '../../src/rendering/pixi/world-hit-test';
import { screenToWorld, worldToScreen } from '../../src/rendering/shared/world-camera';
import { createRenderingFixture, demoRenderingSource as demo } from '../fixtures/rendering-module';

describe('world target picking', () => {
  it('picks the independently stretched NPC using its rotated per-axis bounds', () => {
    const game = createRenderingFixture(
      {
        ...demo,
        starts: demo.starts.map(start => ({
          ...start,
          npcSpawn: { shipDefinitionId: 3, governmentId: 1, encounterId: 'station-patrol', seed: 7 },
        })),
      },
      rules
    );
    const store = createAppStore(game);
    store.getState().startGame('surveyor');
    const world = store.getState().world!,
      npc = world.entities.find(entity => entity.kind === 'npc-ship')!;
    const player = world.entities.find(entity => entity.kind === 'player-ship')!;
    const angle = (33 * Math.PI) / 180;
    const frame = {
      player: player.location.position,
      zoom: world.cameraZoom,
      transforms: new Map([[npc.id, { ...player.location.position, rotationDegrees: 33 }]]),
    };
    const atLocal = (x: number, y: number) =>
      worldToScreen(
        {
          x: player.location.position.x + x * Math.cos(angle) - y * Math.sin(angle),
          y: player.location.position.y + x * Math.sin(angle) + y * Math.cos(angle),
        },
        player.location.position,
        game.definition.viewport,
        world.cameraZoom
      );
    // The independent NPC is50×36 logical pixels, from unchanged40×48 artwork.
    expect(pickWorldTarget(atLocal(24, 0), world, game.definition, frame)).toBe(npc.id);
    expect(pickWorldTarget(atLocal(26, 0), world, game.definition, frame)).toBeNull();
    expect(pickWorldTarget(atLocal(0, 17), world, game.definition, frame)).toBe(npc.id);
    expect(pickWorldTarget(atLocal(0, 19), world, game.definition, frame)).toBeNull();
  });
  it('keeps NPC picking at the base scale when its definition has a smaller player representation', () => {
    const module = createRenderingFixture(
      {
        ...demo,
        starts: demo.starts.map(start => ({
          ...start,
          npcSpawn: { shipDefinitionId: 1, governmentId: 1, encounterId: 'station-patrol', seed: 7 },
        })),
        visuals: {
          ...demo.visuals,
          entities: demo.visuals.entities.map(visual =>
            visual.entityDefinitionId === 1 ? { ...visual, scale: 0.5, playerScale: 0.25 } : visual
          ),
        },
      },
      rules
    );
    const store = createAppStore(module);
    store.getState().startGame('surveyor');
    const world = store.getState().world!;
    const npc = world.entities.find(entity => entity.kind === 'npc-ship')!;
    const player = world.entities.find(entity => entity.kind === 'player-ship')!;
    const atOffset = (x: number) =>
      worldToScreen(
        {
          x: npc.location.position.x + x,
          y: npc.location.position.y,
        },
        player.location.position,
        module.definition.viewport,
        world.cameraZoom
      );
    expect(pickWorldTarget(atOffset(9), world, module.definition)).toBe(npc.id);
    expect(pickWorldTarget(atOffset(11), world, module.definition)).toBeNull();
  });

  it('picks the scaled rotated bounds rather than the source bitmap rectangle', () => {
    const module = createRenderingFixture(
      {
        ...demo,
        visuals: { ...demo.visuals, entities: demo.visuals.entities.map(visual => ({ ...visual, scale: 0.5 })) },
      },
      rules
    );
    const store = createAppStore(module);
    store.getState().startGame('surveyor');
    store
      .getState()
      .advanceWorld({ accelerate: false, decelerate: false, turnLeft: false, turnRight: false, zoomOut: true });
    const world = store.getState().world!;
    const station = world.entities.find(entity => entity.kind === 'station')!;
    const player = world.entities.find(entity => entity.kind === 'player-ship')!;
    const radians = (station.location.rotationDegrees * Math.PI) / 180;
    const atLocalX = (x: number) =>
      worldToScreen(
        {
          x: station.location.position.x + x * Math.cos(radians),
          y: station.location.position.y + x * Math.sin(radians),
        },
        player.location.position,
        module.definition.viewport,
        world.cameraZoom
      );
    // Authored station bitmap is64 pixels wide, scaled to32: its half-width
    // is16. A point at17 is inside the old bitmap box but outside the artwork.
    expect(pickWorldTarget(atLocalX(15), world, module.definition)).toBe(station.id);
    expect(pickWorldTarget(atLocalX(17), world, module.definition)).toBeNull();
  });

  it('inverts camera projection at each zoom and respects rotated station bounds', () => {
    const module = createRenderingFixture(demo, rules);
    const store = createAppStore(module);
    store.getState().startGame('surveyor');
    store
      .getState()
      .advanceWorld({ accelerate: false, decelerate: false, turnLeft: false, turnRight: false, zoomOut: true });
    const world = store.getState().world!;
    const station = world.entities.find(entity => entity.kind === 'station')!;
    const player = world.entities.find(entity => entity.kind === 'player-ship')!;
    const center = worldToScreen(
      station.location.position,
      player.location.position,
      module.definition.viewport,
      world.cameraZoom
    );
    expect(center.x).toBeCloseTo(360 + 400 / 1.5);
    expect(center.y).toBeCloseTo(240 - 210 / 1.5);
    const restored = screenToWorld(center, player.location.position, module.definition.viewport, world.cameraZoom);
    expect(restored.x).toBeCloseTo(station.location.position.x);
    expect(restored.y).toBeCloseTo(station.location.position.y);
    expect(pickWorldTarget(center, world, module.definition)).toBe(station.id);
    const angle = (15 * Math.PI) / 180;
    const inside = worldToScreen(
      {
        x: station.location.position.x + 30 * Math.cos(angle),
        y: station.location.position.y + 30 * Math.sin(angle),
      },
      player.location.position,
      module.definition.viewport,
      world.cameraZoom
    );
    expect(pickWorldTarget(inside, world, module.definition)).toBe(station.id);
    const outside = worldToScreen(
      {
        x: station.location.position.x + 35 * Math.cos(angle),
        y: station.location.position.y + 35 * Math.sin(angle),
      },
      player.location.position,
      module.definition.viewport,
      world.cameraZoom
    );
    expect(pickWorldTarget(outside, world, module.definition)).toBeNull();
    expect(pickWorldTarget({ x: -1, y: 100 }, world, module.definition)).toBeNull();
    expect(pickWorldTarget({ x: 20, y: 20 }, world, module.definition)).toBeNull();
  });
});
