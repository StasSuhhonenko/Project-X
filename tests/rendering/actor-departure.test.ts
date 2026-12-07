/** Warp-out presentation: the renderer-neutral sampler and the Pixi adapter
 * (with a small Pixi double; actual GPU appearance is a browser review). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createActorDepartureEffects } from '../../src/rendering/pixi/actor-departure-effects';
import type { PixiSceneDefinition } from '../../src/rendering/pixi/configuration';
import type { WorldEntitySprite } from '../../src/rendering/pixi/world-entity-sprite';
import {
  ActorDepartureAppearanceSchema,
  sampleActorDeparture,
  type ActorDepartureAppearance,
} from '../../src/rendering/shared/actor-departure';
import type { WorldState } from '../../src/simulation/model/world-state';

const created = vi.hoisted(() => [] as any[]);
vi.mock('pixi.js', () => {
  class Sprite {
    anchor = { set: vi.fn() };
    position = {
      x: 0,
      y: 0,
      set(x: number, y: number) {
        this.x = x;
        this.y = y;
      },
    };
    width = 0;
    height = 0;
    rotation = 0;
    alpha = 1;
    visible = true;
    destroyed = false;
    destroy = vi.fn(() => {
      this.destroyed = true;
    });
    constructor(public texture: unknown) {
      created.push(this);
    }
  }
  return { Sprite };
});
afterEach(() => {
  created.length = 0;
});

const frame = (kind: 'actor' | 'flash', scale: number, y: number, alpha = 1) => ({
  kind,
  scaleX: scale,
  scaleY: scale * 2,
  x: 0,
  y,
  alpha,
});
const appearance: ActorDepartureAppearance = ActorDepartureAppearanceSchema.parse({
  frames: [
    frame('actor', 1, 0),
    frame('actor', 0.5, -10),
    frame('flash', 0.25, -20, 0.5),
    frame('flash', 0.25, -20, 0.5),
  ],
  flash: {
    image: 'assets/effects/flash.svg',
    nativeSize: { width: 40, height: 20 },
    pivot: { x: 0.5, y: 0.5, status: 'verified' },
  },
});

describe('actor departure sampling', () => {
  it('starts from the first sample, interpolates same-kind neighbours and never morphs hull into flash', () => {
    expect(sampleActorDeparture(appearance, 0, 0.7)).toMatchObject({ kind: 'actor', scaleX: 1, y: 0 });
    expect(sampleActorDeparture(appearance, 1, 0.5)).toMatchObject({ kind: 'actor', scaleX: 0.75, y: -5 });
    // Across the actor→flash boundary the earlier sample holds for the interval.
    expect(sampleActorDeparture(appearance, 2, 0.9)).toMatchObject({ kind: 'actor', scaleX: 0.5, y: -10 });
    expect(sampleActorDeparture(appearance, 3, 0.4)).toMatchObject({ kind: 'flash', scaleX: 0.25, alpha: 0.5 });
    // A departure longer than the authored list holds its last sample.
    expect(sampleActorDeparture(appearance, 40, 1)).toMatchObject({ kind: 'flash', y: -20 });
  });

  it('requires flash artwork exactly when a frame draws the flash', () => {
    expect(() => ActorDepartureAppearanceSchema.parse({ frames: [frame('flash', 1, 0)] })).toThrow('Flash artwork');
    expect(() =>
      ActorDepartureAppearanceSchema.parse({ frames: [frame('actor', 1, 0)], flash: appearance.flash })
    ).toThrow('Flash artwork');
    expect(() => ActorDepartureAppearanceSchema.parse({ frames: [] })).toThrow();
  });
});

describe('Pixi actor departure effects', () => {
  const world = (elapsedTicks: number | null) =>
    ({
      entities: [
        {
          id: 'entity-7',
          kind: 'npc-ship',
          departure:
            elapsedTicks === null
              ? null
              : { elapsedTicks, durationTicks: 4, notice: { code: 'gone', message: 'Gone.' } },
        },
      ],
    }) as unknown as WorldState;
  const setup = () => {
    const layer = { children: [] as any[], addChildAt: vi.fn(), getChildIndex: vi.fn(() => 0) };
    const effects = createActorDepartureEffects(
      world(0),
      { visuals: { departure: appearance } } as unknown as PixiSceneDefinition,
      new Map([['assets/effects/flash.svg', 'flash-texture' as never]]),
      layer as never
    )!;
    return { effects, layer };
  };
  /** One actor sprite already positioned by the view for this frame. */
  const binding = async (): Promise<WorldEntitySprite> => {
    const { Sprite } = await import('pixi.js');
    const sprite = new Sprite('hull' as never);
    sprite.position.set(100, 50);
    sprite.width = 30;
    sprite.height = 60;
    sprite.rotation = Math.PI / 2;
    sprite.alpha = 0.8;
    return { entityId: 'entity-7', sprite, visual: {} as never };
  };

  it('stretches the actor along its rotated nose, then swaps in the flash and releases it on removal', async () => {
    const { effects, layer } = setup();
    const actor = await binding();
    effects.advance(world(2));
    expect(effects.isDeparting('entity-7')).toBe(true);
    effects.render([actor], 1, 2);
    // Sample 2 is the flash: hull hidden, flash at the rotated forward offset.
    expect(actor.sprite.visible).toBe(false);
    const flash = created.find(item => item.texture === 'flash-texture');
    expect(layer.addChildAt).toHaveBeenCalledWith(flash, 1);
    expect(flash.position.x).toBeCloseTo(100 + 20 / 2);
    expect(flash.position.y).toBeCloseTo(50);
    expect(flash.width).toBeCloseTo((40 * 0.25) / 2);
    expect(flash.height).toBeCloseTo((20 * 0.5) / 2);
    expect(flash.alpha).toBeCloseTo(0.8 * 0.5);

    const next = await binding();
    effects.advance(world(1));
    effects.render([next], 1, 2);
    expect(next.sprite.visible).toBe(true);
    expect(next.sprite.width).toBeCloseTo(15);
    expect(next.sprite.height).toBeCloseTo(60);
    expect(next.sprite.position.x).toBeCloseTo(105);
    expect(flash.destroy).toHaveBeenCalled();

    effects.advance(world(null));
    expect(effects.isDeparting('entity-7')).toBe(false);
  });
});
