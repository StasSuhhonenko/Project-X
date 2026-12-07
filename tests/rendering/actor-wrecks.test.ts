/** Destruction hold: a destroyed actor's existing sprite stays drawn, unmoving,
 * for the module's `hullTicks`, then is released (Pixi double; no GPU). */
import { describe, expect, it, vi } from 'vitest';
import { createActorWrecks } from '../../src/rendering/pixi/actor-wrecks';
import type { PixiSceneDefinition } from '../../src/rendering/pixi/configuration';
import type { WorldEntitySprite } from '../../src/rendering/pixi/world-entity-sprite';
import type { WorldState } from '../../src/simulation/model/world-state';

const viewport = { width: 600, height: 450, cameraAnchor: { x: 300, y: 225 } };
const definition = (hullTicks?: number) =>
  ({
    viewport,
    visuals: hullTicks === undefined ? {} : { destruction: { hullTicks } },
  }) as unknown as PixiSceneDefinition;
const event = {
  actorEntityId: 'entity-7',
  kind: 'npc-ship',
  definitionId: 1,
  position: { x: 40, y: -20 },
  rotationDegrees: 90,
  tick: 10,
};
const world = (tick: number, deaths = [event]) => ({ tick, actorDeathEvents: deaths }) as unknown as WorldState;
const binding = (): WorldEntitySprite => {
  const position = {
    x: 0,
    y: 0,
    set(x: number, y: number) {
      position.x = x;
      position.y = y;
    },
  };
  return {
    entityId: 'entity-7',
    visual: { nativeSize: { width: 20, height: 10 }, pivot: { x: 0.5, y: 0.5 } } as never,
    sprite: { position, width: 0, height: 0, rotation: 0, visible: true, destroy: vi.fn() } as never,
  };
};

describe('actor wrecks', () => {
  it('holds the hull at its death transform for hullTicks counting the death tick', () => {
    const wrecks = createActorWrecks(definition(5));
    const hull = binding();
    expect(wrecks.adopt(hull, world(10))).toBe(true);
    wrecks.render({ x: 0, y: 0, rotationDegrees: 0 }, 1);
    expect(hull.sprite.visible).toBe(true);
    expect(hull.sprite.position).toMatchObject({ x: 340, y: 205 });
    expect(hull.sprite.rotation).toBeCloseTo(Math.PI / 2);
    wrecks.advance(world(14, []));
    expect(hull.sprite.destroy).not.toHaveBeenCalled();
    // Frame 12 of the source clip: the hull is gone, only the burst remains.
    wrecks.advance(world(15, []));
    expect(hull.sprite.destroy).toHaveBeenCalledTimes(1);
  });

  it('declines actors without a death this tick, or modules without the policy', () => {
    expect(createActorWrecks(definition(5)).adopt(binding(), world(10, []))).toBe(false);
    expect(createActorWrecks(definition()).adopt(binding(), world(10))).toBe(false);
    const wrecks = createActorWrecks(definition(5));
    const hull = binding();
    wrecks.adopt(hull, world(10));
    wrecks.clear();
    expect(hull.sprite.destroy).toHaveBeenCalledTimes(1);
  });
});
