/**
 * Shared shield-impact flash: an independently authored policy on the demo
 * module exercises publication validation, preloading, the renderer-neutral
 * trigger tracker and the Pixi overlay adapter. GPU appearance is a browser
 * checkpoint, not asserted here.
 */
import { describe, expect, it, vi } from 'vitest';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { entityVisualSize } from '../../src/rendering/pixi/entity-visual-size';
import { sceneAssetPaths } from '../../src/rendering/pixi/scene-asset-paths';
import { createShieldFlashEffects } from '../../src/rendering/pixi/shield-flash-effects';
import {
  createShieldFlashTracker,
  ShieldFlashAppearanceSchema,
  shieldFlashColorMatrix,
  type ShieldFlashAppearance,
} from '../../src/rendering/shared/shield-flash';
import type { WorldState } from '../../src/simulation/model/world-state';
import { createRenderingFixture, demoRenderingSource } from '../fixtures/rendering-module';

vi.mock('pixi.js', () => {
  class Point {
    x = 0;
    y = 0;
    set(x: number, y: number) {
      this.x = x;
      this.y = y;
    }
    copyFrom(other: { x: number; y: number }) {
      this.x = other.x;
      this.y = other.y;
    }
  }
  return {
    Sprite: class {
      visible = true;
      alpha = 1;
      rotation = 0;
      width = 0;
      height = 0;
      filters: unknown[] = [];
      position = new Point();
      anchor = new Point();
      destroy = vi.fn();
      constructor(public texture: unknown) {}
    },
    ColorMatrixFilter: class {
      matrix: number[] = [];
      destroy = vi.fn();
    },
  };
});

/** Independent of BM1: different colours, curve, threshold and replacement art. */
const policy: ShieldFlashAppearance = ShieldFlashAppearanceSchema.parse({
  colorTransform: {
    red: { multiplier: 0.5, offset: 51 },
    green: { multiplier: 1, offset: 0 },
    blue: { multiplier: -1, offset: 255 },
  },
  alphaByTick: [0.6, 0.2],
  player: { requirePriorShields: true },
  npc: { remainingDurabilityAbovePercent: 25 },
  entities: [
    { entityDefinitionId: 1 },
    {
      entityDefinitionId: 3,
      artwork: {
        image: demoRenderingSource.visuals.entities.find(visual => visual.entityDefinitionId === 2)!.image,
        nativeSize: { width: 10, height: 20 },
        scale: 2,
        pivot: { x: 0.25, y: 0.5, status: 'verified' },
      },
    },
  ],
});

function fixture(authored: unknown = policy, start = 'surveyor') {
  const source = { ...demoRenderingSource, visuals: { ...demoRenderingSource.visuals, shieldFlash: authored } };
  const game = createRenderingFixture(source, rules);
  const store = createAppStore(game);
  store.getState().startGame(start);
  return { game, world: store.getState().world! };
}

/** Next observed tick with one actor's durability replaced. */
function hit(world: WorldState, id: string, condition: { hull: number; shields: number }, ticks = 1): WorldState {
  return {
    ...world,
    tick: world.tick + ticks,
    entities: world.entities.map(entity =>
      entity.id === id && 'condition' in entity
        ? ({ ...entity, condition: { ...entity.condition, ...condition } } as typeof entity)
        : entity
    ),
  };
}

const maxima = () => ({ hull: 80, shields: 25 });

describe('shield flash publication', () => {
  it('accepts an authored policy and preloads its replacement artwork', () => {
    const { game, world } = fixture();
    expect(game.definition.visuals.shieldFlash?.entities).toHaveLength(2);
    expect(sceneAssetPaths(world, game.definition)).toContain(policy.entities[1]!.artwork!.image);
  });

  it('rejects structures, unknown ships and duplicate entries', () => {
    expect(() => fixture({ ...policy, entities: [{ entityDefinitionId: 2 }] })).toThrow('Shield flash entity');
    expect(() => fixture({ ...policy, entities: [{ entityDefinitionId: 99 }] })).toThrow('Shield flash entity');
    expect(() => fixture({ ...policy, entities: [{ entityDefinitionId: 1 }, { entityDefinitionId: 1 }] })).toThrow();
  });

  it('converts 0-255 channel offsets into the 0-1 colour-matrix convention', () => {
    // prettier-ignore
    expect(shieldFlashColorMatrix(policy)).toEqual([
      0.5, 0, 0, 0, 0.2,
      0, 1, 0, 0, 0,
      0, 0, -1, 0, 1,
      0, 0, 0, 1, 0,
    ]);
  });
});

describe('shield flash tracker', () => {
  it('plays the authored curve once per tick after a shielded player hit, then ends', () => {
    const { world } = fixture();
    const tracker = createShieldFlashTracker(world, policy, maxima);
    const struck = hit(world, world.playerEntityId, { hull: 80, shields: 10 });
    tracker.advance(struck);
    expect(tracker.sample(world.playerEntityId)).toBe(0.6);
    // Same tick republished: no second evaluation, no progress.
    tracker.advance(struck);
    expect(tracker.sample(world.playerEntityId)).toBe(0.6);
    tracker.advance({ ...struck, tick: struck.tick + 1 });
    expect(tracker.sample(world.playerEntityId)).toBe(0.2);
    tracker.advance({ ...struck, tick: struck.tick + 2 });
    expect(tracker.sample(world.playerEntityId)).toBe(0);
  });

  it('honours the prior-shields requirement for the player', () => {
    const { world } = fixture();
    const drained = hit(world, world.playerEntityId, { hull: 80, shields: 0 }, 0);
    const strict = createShieldFlashTracker(drained, policy, maxima);
    strict.advance(hit(drained, world.playerEntityId, { hull: 70, shields: 0 }));
    expect(strict.sample(world.playerEntityId)).toBe(0);
    const lenient = createShieldFlashTracker(drained, { ...policy, player: { requirePriorShields: false } }, maxima);
    lenient.advance(hit(drained, world.playerEntityId, { hull: 70, shields: 0 }));
    expect(lenient.sample(world.playerEntityId)).toBe(0.6);
  });

  it('flashes an NPC only while its remaining share exceeds the threshold', () => {
    const { world } = fixture();
    const npc = world.entities.find(entity => entity.kind === 'npc-ship')!;
    const tracker = createShieldFlashTracker(world, policy, maxima);
    // 60 of 105 remains (57%): above 25%.
    tracker.advance(hit(world, npc.id, { hull: 60, shields: 0 }));
    expect(tracker.sample(npc.id)).toBe(0.6);
    const low = createShieldFlashTracker(world, policy, maxima);
    // 20 of 105 remains (19%): no flash.
    low.advance(hit(world, npc.id, { hull: 20, shields: 0 }));
    expect(low.sample(npc.id)).toBe(0);
  });

  it('ignores gains, uncovered ships, missing maxima and omitted roles', () => {
    const { world } = fixture();
    const npc = world.entities.find(entity => entity.kind === 'npc-ship')!;
    const damaged = hit(world, world.playerEntityId, { hull: 80, shields: 10 }, 0);
    const tracker = createShieldFlashTracker(damaged, policy, maxima);
    tracker.advance(hit(damaged, world.playerEntityId, { hull: 80, shields: 12 }));
    expect(tracker.sample(world.playerEntityId)).toBe(0);
    const uncovered = createShieldFlashTracker(world, { ...policy, entities: [{ entityDefinitionId: 3 }] }, maxima);
    uncovered.advance(hit(world, npc.id, { hull: 70, shields: 25 }));
    expect(uncovered.sample(npc.id)).toBe(0);
    const unknown = createShieldFlashTracker(world, policy, () => undefined);
    unknown.advance(hit(world, npc.id, { hull: 70, shields: 25 }));
    expect(unknown.sample(npc.id)).toBe(0);
    const { npc: _npc, player: _player, ...silent } = policy;
    const roleless = createShieldFlashTracker(world, silent as ShieldFlashAppearance, maxima);
    roleless.advance(
      hit(hit(world, npc.id, { hull: 70, shields: 25 }), world.playerEntityId, { hull: 80, shields: 1 }, 0)
    );
    expect(roleless.sample(npc.id)).toBe(0);
    expect(roleless.sample(world.playerEntityId)).toBe(0);
  });

  it('resets without replaying and forgets departed actors', () => {
    const { world } = fixture();
    const npc = world.entities.find(entity => entity.kind === 'npc-ship')!;
    const tracker = createShieldFlashTracker(world, policy, maxima);
    const struck = hit(world, npc.id, { hull: 70, shields: 25 });
    tracker.advance(struck);
    expect(tracker.sample(npc.id)).toBe(0.6);
    tracker.reset(struck);
    expect(tracker.sample(npc.id)).toBe(0);
    tracker.advance(hit(struck, npc.id, { hull: 60, shields: 25 }));
    expect(tracker.sample(npc.id)).toBe(0.6);
    tracker.advance({ ...struck, tick: struck.tick + 2, entities: struck.entities.filter(e => e.id !== npc.id) });
    expect(tracker.sample(npc.id)).toBe(0);
  });
});

describe('Pixi shield flash overlays', () => {
  type MockSprite = {
    visible: boolean;
    alpha: number;
    rotation: number;
    width: number;
    height: number;
    filters: unknown[];
    texture: unknown;
    position: { x: number; y: number; set(x: number, y: number): void };
    anchor: { x: number; y: number };
    destroy: ReturnType<typeof vi.fn>;
  };

  function layer() {
    const children: unknown[] = [];
    return {
      children,
      addChildAt: (child: unknown, index: number) => children.splice(index, 0, child),
      getChildIndex: (child: unknown) => children.indexOf(child),
    };
  }

  it('returns null when the module declares no flash', () => {
    const { visuals } = demoRenderingSource;
    const game = createRenderingFixture({ ...demoRenderingSource, visuals }, rules);
    const store = createAppStore(game);
    store.getState().startGame('surveyor');
    expect(createShieldFlashEffects(store.getState().world!, game.definition, new Map(), layer() as never)).toBeNull();
  });

  it('places a filtered copy just above its owner, scaled by the owner and its alpha', async () => {
    const { Sprite } = await import('pixi.js');
    const { game, world } = fixture();
    const target = layer();
    const playerVisual = game.definition.visuals.entities.find(visual => visual.entityDefinitionId === 1)!;
    const owner = new Sprite('player-texture' as never) as unknown as MockSprite;
    const other = new Sprite('other' as never);
    target.children.push(owner, other);
    owner.position.set(30, 40);
    owner.rotation = 1.5;
    owner.width = 64;
    owner.height = 32;
    owner.alpha = 0.5;
    const effects = createShieldFlashEffects(world, game.definition, new Map(), target as never)!;
    const owners = [
      { entityId: world.playerEntityId, visual: playerVisual, sprite: owner as never, role: 'player' as const },
    ];
    effects.render(owners);
    expect(target.children).toHaveLength(2);
    effects.advance(hit(world, world.playerEntityId, { hull: 80, shields: 5 }));
    effects.render(owners);
    const overlay = target.children[1] as MockSprite;
    expect(target.children[2]).toBe(other);
    expect(overlay).toMatchObject({ visible: true, alpha: 0.3, rotation: 1.5, width: 64, height: 32 });
    expect(overlay.position).toMatchObject({ x: 30, y: 40 });
    expect(overlay.texture).toBe('player-texture');
    expect(overlay.filters).toHaveLength(1);
    effects.hide(world.playerEntityId);
    expect(overlay.visible).toBe(false);
    effects.render([]);
    expect(overlay.destroy).toHaveBeenCalled();
    effects.destroy();
  });

  it('draws replacement art at its own registration and the owner display factor', async () => {
    const { Sprite } = await import('pixi.js');
    const { game, world } = fixture(policy, 'lifecycle-survey');
    const target = layer();
    const replacementTexture = { replacement: true };
    const visual = game.definition.visuals.entities.find(item => item.entityDefinitionId === 3)!;
    const owner = new Sprite('ship-3' as never) as unknown as MockSprite;
    target.children.push(owner);
    // Owner drawn at half its base size (zoom denominator 2); its own
    // per-axis bitmap scale must not leak into the replacement's registration.
    owner.width = entityVisualSize(visual).width / 2;
    owner.height = entityVisualSize(visual).height / 2;
    const textures = new Map([[policy.entities[1]!.artwork!.image, replacementTexture]]);
    const effects = createShieldFlashEffects(world, game.definition, textures as never, target as never)!;
    effects.advance(hit(world, world.playerEntityId, { hull: 80, shields: 5 }));
    effects.render([{ entityId: world.playerEntityId, visual, sprite: owner as never, role: 'world' }]);
    const overlay = target.children[1] as MockSprite;
    expect(overlay.texture).toBe(replacementTexture);
    expect(overlay.anchor).toMatchObject({ x: 0.25, y: 0.5 });
    expect(overlay).toMatchObject({ width: 10, height: 20 });
  });
});
