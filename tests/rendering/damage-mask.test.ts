/**
 * Shared hull-damage mask: an independently authored policy on the demo
 * module exercises publication validation, the renderer-neutral frame and
 * placement rules, durability measures, and the Pixi stencil adapter. GPU
 * appearance is a browser checkpoint, not asserted here.
 */
import { describe, expect, it, vi } from 'vitest';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createDamageMaskEffects } from '../../src/rendering/pixi/damage-mask-effects';
import { entityVisualSize } from '../../src/rendering/pixi/entity-visual-size';
import {
  DamageMaskAppearanceSchema,
  damageMaskFrameNumber,
  damageMaskPercent,
  damageMaskPlacement,
  type DamageMaskAppearance,
} from '../../src/rendering/shared/damage-mask';
import type { WorldState } from '../../src/simulation/model/world-state';
import { createRenderingFixture, demoRenderingSource } from '../fixtures/rendering-module';

vi.mock('pixi.js', () => {
  class Point {
    x = 0;
    y = 0;
    set(x: number, y?: number) {
      this.x = x;
      this.y = y ?? x;
    }
    copyFrom(other: { x: number; y: number }) {
      this.x = other.x;
      this.y = other.y;
    }
  }
  return {
    Graphics: class {
      calls: string[] = [];
      position = new Point();
      scale = new Point();
      rotation = 0;
      destroyed = false;
      clear() {
        this.calls = [];
        return this;
      }
      moveTo(x: number, y: number) {
        this.calls.push(`M${x},${y}`);
        return this;
      }
      lineTo(x: number, y: number) {
        this.calls.push(`L${x},${y}`);
        return this;
      }
      quadraticCurveTo(cx: number, cy: number, x: number, y: number) {
        this.calls.push(`Q${cx},${cy},${x},${y}`);
        return this;
      }
      closePath() {
        this.calls.push('Z');
        return this;
      }
      fill() {
        this.calls.push('fill');
        return this;
      }
      cut() {
        this.calls.push('cut');
        return this;
      }
      destroy() {
        this.destroyed = true;
      }
    },
  };
});

const square = (size: number) => ({
  start: [-size, -size] as const,
  segments: [{ to: [size, -size] as const }, { to: [size, size] as const }, { to: [-size, size] as const }],
});

/** Independent of BM1: three 33 % frames, a curve, a hole, different paddings. */
const policy: DamageMaskAppearance = DamageMaskAppearanceSchema.parse({
  percentPerFrame: 40,
  player: {
    frames: [
      { bounds: { left: -10, top: -10, right: 10, bottom: 10 }, regions: [{ outline: square(10), holes: [] }] },
      {
        bounds: { left: -10, top: -10, right: 10, bottom: 10 },
        regions: [{ outline: square(10), holes: [square(2)] }],
      },
      {
        bounds: { left: -5, top: -10, right: 5, bottom: 10 },
        regions: [
          {
            outline: {
              start: [-5, -10],
              segments: [{ to: [5, -10] }, { control: [8, 0], to: [5, 10] }, { to: [-5, 10] }],
            },
            holes: [],
          },
        ],
      },
    ],
    origin: { x: 1, y: -2 },
    paddingPixels: 4,
    boundsFrame: 'current',
  },
  actors: {
    frames: [
      { bounds: { left: -20, top: -20, right: 20, bottom: 20 }, regions: [{ outline: square(20), holes: [] }] },
      { bounds: { left: -10, top: -10, right: 10, bottom: 10 }, regions: [{ outline: square(10), holes: [] }] },
    ],
    origin: { x: 0, y: 0 },
    paddingPixels: 0,
    boundsFrame: 'first',
  },
});

function fixture(authored: unknown = policy) {
  const source = { ...demoRenderingSource, visuals: { ...demoRenderingSource.visuals, damageMask: authored } };
  const game = createRenderingFixture(source, rules);
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  return { game, world: store.getState().world! };
}

function damage(world: WorldState, id: string, condition: { hull: number; shields: number }): WorldState {
  return {
    ...world,
    entities: world.entities.map(entity =>
      entity.id === id && 'condition' in entity
        ? ({ ...entity, condition: { ...entity.condition, ...condition } } as typeof entity)
        : entity
    ),
  };
}

describe('damage mask rules', () => {
  it('selects the legacy floor(frames + 1 - percent / step) frame, clamped', () => {
    // Five 20 % frames, as in the original: above 80 -> 1 ... above 0 -> 5.
    const frame = (percent: number) => damageMaskFrameNumber(percent, 5, 20);
    expect([100, 81, 80.5, 80, 61, 60, 41, 40, 21, 20, 1, 0.1].map(frame)).toEqual([
      1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 5,
    ]);
    expect(frame(0)).toBe(5);
    expect(frame(-10)).toBe(5);
    expect(frame(150)).toBe(1);
    expect(frame(Number.NaN)).toBe(1);
  });

  it('fits current or first bounds to the artwork plus padding about a fixed origin', () => {
    expect(damageMaskPlacement(policy.player!, 3, { width: 26, height: -36 })).toEqual({
      originX: 1,
      originY: -2,
      scaleX: 3,
      scaleY: 2,
    });
    // `first` keeps the frame-1 scale even when later frames are smaller.
    expect(damageMaskPlacement(policy.actors!, 2, { width: 40, height: 20 })).toEqual({
      originX: 0,
      originY: 0,
      scaleX: 1,
      scaleY: 0.5,
    });
  });

  it('measures player hull, NPC hull plus shields and station strength', () => {
    const { world } = fixture();
    const maximum = () => ({ hull: 100, shields: 100 });
    const player = world.entities.find(entity => entity.kind === 'player-ship')!;
    expect(damageMaskPercent({ ...player, condition: { hull: 25, shields: 100 } } as never, maximum)).toBe(25);
    const npc = world.entities.find(entity => entity.kind === 'npc-ship');
    if (npc) expect(damageMaskPercent({ ...npc, condition: { hull: 25, shields: 25 } } as never, maximum)).toBe(25);
    const station = {
      kind: 'station',
      combat: { strength: 30, maximumStrength: 120 },
    } as never;
    expect(damageMaskPercent(station, maximum)).toBe(25);
    expect(damageMaskPercent({ kind: 'station', combat: null } as never, maximum)).toBe(100);
    expect(damageMaskPercent({ kind: 'planet' } as never, maximum)).toBeNull();
    expect(damageMaskPercent(player, () => undefined)).toBeNull();
  });

  it('lets a policy measure NPC ships by hull only, so shields no longer hide hull damage', () => {
    const maximum = () => ({ hull: 100, shields: 100 });
    const npc = { kind: 'npc-ship', definitionId: 1, condition: { hull: 100, shields: 10 } } as never;
    const hit = { kind: 'npc-ship', definitionId: 1, condition: { hull: 30, shields: 100 } } as never;
    // Default (legacy) measure: shield loss alone cuts the art; shields hide hull loss.
    expect(damageMaskPercent(npc, maximum)).toBeCloseTo(55);
    expect(damageMaskPercent(hit, maximum)).toBeCloseTo(65);
    // Hull-only: whole art while the hull is intact, whatever the shields.
    expect(damageMaskPercent(npc, maximum, 'hull')).toBe(100);
    expect(damageMaskPercent(hit, maximum, 'hull')).toBe(30);
    expect(damageMaskPercent(npc, () => ({ hull: 0, shields: 100 }), 'hull')).toBeNull();
    // Stations keep their scalar strength under either measure.
    const station = { kind: 'station', combat: { strength: 30, maximumStrength: 120 } } as never;
    expect(damageMaskPercent(station, maximum, 'hull')).toBe(25);
  });

  it('rejects empty bounds and too-short contours at publication', () => {
    const empty = { ...policy.player!.frames[0]!, bounds: { left: 0, top: 0, right: 0, bottom: 5 } };
    expect(() => fixture({ ...policy, player: { ...policy.player, frames: [empty] } })).toThrow();
    const short = { start: [0, 0], segments: [{ to: [1, 1] }] };
    expect(() =>
      fixture({
        ...policy,
        player: { ...policy.player, frames: [{ ...empty, regions: [{ outline: short, holes: [] }] }] },
      })
    ).toThrow();
  });
});

describe('Pixi damage masks', () => {
  type MockGraphics = {
    calls: string[];
    position: { x: number; y: number };
    scale: { x: number; y: number };
    rotation: number;
    destroyed: boolean;
  };
  const layer = () => {
    const children: unknown[] = [];
    return { children, addChild: (child: unknown) => children.push(child) };
  };
  const sprite = () => ({
    position: { x: 30, y: 40 },
    rotation: 1.25,
    width: 0,
    height: 0,
    mask: null as unknown,
    destroyed: false,
  });

  it('returns null when the module declares no mask', () => {
    const game = createRenderingFixture(demoRenderingSource, rules);
    const store = createAppStore(game);
    store.getState().startGame('surveyor');
    expect(createDamageMaskEffects(store.getState().world!, game.definition, layer() as never)).toBeNull();
  });

  it('masks the owner, mirrors its transform and redraws only on frame changes', () => {
    const { game, world } = fixture();
    const target = layer();
    const visual = game.definition.visuals.entities.find(item => item.entityDefinitionId === 1)!;
    const base = entityVisualSize(visual, 'player');
    const owner = sprite();
    owner.width = base.width * 2;
    owner.height = base.height * 2;
    const owners = [{ entityId: world.playerEntityId, visual, sprite: owner as never, role: 'player' as const }];
    const effects = createDamageMaskEffects(world, game.definition, target as never)!;

    effects.render(owners);
    const graphics = target.children[0] as MockGraphics;
    expect(owner.mask).toBe(graphics);
    expect(graphics.calls).toContain('fill');
    expect(graphics.calls).not.toContain('cut');
    expect(graphics.position).toEqual({ x: 30, y: 40 });
    expect(graphics.rotation).toBe(1.25);
    expect(graphics.scale).toEqual({ x: 2, y: 2 });

    // 50 % hull selects frame 2 (above 40 %): one outline and one cut hole.
    const player = world.entities.find(entity => entity.id === world.playerEntityId)!;
    const maximum = 'condition' in player ? player.condition.hull : 0;
    effects.advance(damage(world, world.playerEntityId, { hull: maximum / 2, shields: 0 }));
    effects.render(owners);
    expect(graphics.calls.filter(call => call === 'cut')).toHaveLength(1);
    const drawn = graphics.calls;
    effects.render(owners);
    expect(graphics.calls).toBe(drawn);

    // Frame 3 uses its own narrower bounds and a quadratic edge.
    effects.advance(damage(world, world.playerEntityId, { hull: maximum / 10, shields: 0 }));
    effects.render(owners);
    expect(graphics.calls.some(call => call.startsWith('Q'))).toBe(true);
  });

  it('releases masks of departed owners and on destroy', () => {
    const { game, world } = fixture();
    const target = layer();
    const visual = game.definition.visuals.entities.find(item => item.entityDefinitionId === 1)!;
    const owner = sprite();
    const effects = createDamageMaskEffects(world, game.definition, target as never)!;
    effects.render([{ entityId: world.playerEntityId, visual, sprite: owner as never, role: 'player' }]);
    const graphics = target.children[0] as MockGraphics;
    effects.render([]);
    expect(owner.mask).toBeNull();
    expect(graphics.destroyed).toBe(true);
    const next = sprite();
    effects.render([{ entityId: world.playerEntityId, visual, sprite: next as never, role: 'player' }]);
    effects.destroy();
    expect(next.mask).toBeNull();
  });

  it('leaves a role without a mask set unmasked', () => {
    const { game, world } = fixture({ ...policy, player: undefined });
    const target = layer();
    const visual = game.definition.visuals.entities.find(item => item.entityDefinitionId === 1)!;
    const owner = sprite();
    const effects = createDamageMaskEffects(world, game.definition, target as never)!;
    effects.render([{ entityId: world.playerEntityId, visual, sprite: owner as never, role: 'player' }]);
    expect(owner.mask).toBeNull();
    expect(target.children).toHaveLength(0);
  });
});
