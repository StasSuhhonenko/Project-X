/** Independently authored visual fixtures exercise ownership, source affine
 * composition and restore behavior; GPU appearance has a browser checkpoint. */
import { describe, expect, it, vi } from 'vitest';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import type { SpecialEffectVisual } from '../../src/rendering/pixi/configuration';
import { sceneAssetPaths } from '../../src/rendering/pixi/scene-asset-paths';
import { createSpecialEffects } from '../../src/rendering/pixi/special-effects';
import { createActorOpacity } from '../../src/rendering/shared/actor-opacity';
import { createTransformHistory } from '../../src/rendering/shared/transform-history';
import type { SpecialEffectGeometry } from '../../src/simulation/geometry/combat-geometry';
import { specialEffectAppearance, specialEffectBounds } from '../../src/simulation/geometry/effect-geometry';
import type { SpecialEffectState } from '../../src/simulation/model/special-effect-state';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { createRenderingFixture, demoRenderingSource as data } from '../fixtures/rendering-module';

vi.mock('pixi.js', () => ({
  Sprite: class {
    visible = false;
    alpha = 1;
    texture: unknown;
    anchor = { set: vi.fn() };
    setFromMatrix = vi.fn();
    destroy = vi.fn();
    constructor(texture: unknown) {
      this.texture = texture;
    }
  },
  Matrix: class {
    constructor(
      public a: number,
      public b: number,
      public c: number,
      public d: number,
      public tx: number,
      public ty: number
    ) {}
  },
}));

const geometry: SpecialEffectGeometry = {
  id: 'independent-field',
  kind: 'pulse',
  layers: [
    {
      id: 'field',
      bounds: { left: 0, top: 0, right: 10, bottom: 4 },
      transform: [1, 0, 0, 1, -5, -2],
      rotationDegreesPerTick: 90,
    },
  ],
  innerTransform: [1, 0, 0, 1, 3, 2],
};
const visual: SpecialEffectVisual = {
  id: geometry.id,
  kind: 'pulse',
  layers: [{ id: 'field', image: 'assets/field.svg', nativeSize: { width: 10, height: 4 } }],
};
function fixture() {
  const game = createRenderingFixture(data, rules),
    store = createAppStore(game);
  store.getState().startGame('signal-weaver');
  const world = store.getState().world!;
  const policy = rules.getSpecialWeapon!(103)!;
  if (policy.kind !== 'pulse') throw Error('Expected authored independent pulse.');
  const effect: SpecialEffectState = {
    id: 'entity-999',
    kind: 'pulse',
    emitterEntityId: world.playerEntityId,
    emitterDefinitionId: selectPlayerEntity(world).definitionId,
    weaponDefinitionId: 103,
    systemId: selectPlayerEntity(world).location.systemId,
    origin: { x: 10, y: 20 },
    spawnedTick: 0,
    ageTicks: 1,
    effectDefinitionId: visual.id,
    policy: policy.policy,
    cursor: 1,
    scalePercent: 100,
    alphaPercent: 100,
    scanSegments: [{ firstAgeTick: 1, slotCount: 1 }],
  };
  return {
    world,
    effect,
    definition: {
      ...game.definition,
      combatGeometry: { ...game.definition.combatGeometry, specialEffects: [geometry] },
      visuals: { ...game.definition.visuals, specialEffects: [visual] },
    },
  };
}
describe('special effect presentation', () => {
  it('composes rotation, nested registration and world origin using fractional source bounds', () => {
    const { effect } = fixture();
    expect(specialEffectBounds(effect, geometry)).toEqual({ left: 11, right: 15, top: 17, bottom: 27 });
    const padded = {
      ...geometry,
      layers: [
        {
          ...geometry.layers[0]!,
          nativeSize: { width: 11, height: 5 },
          bounds: { left: 0, top: 0, right: 10, bottom: 4 },
        },
      ],
    };
    expect(specialEffectBounds(effect, padded)).toEqual(specialEffectBounds(effect, geometry));
  });
  it('retains static transparent collision bounds while rendering no visible ink', () => {
    const { effect } = fixture();
    const nested: SpecialEffectGeometry = {
      ...geometry,
      innerAnimation: {
        initialScalePercent: 100,
        growthPerTick: 0.5,
        initialAlphaPercent: 100,
        fadePerTick: 0.5,
        minimumAlphaPercent: 5,
        alphaQuantumPercent: 100 / 256,
        stepEveryTicks: 2,
        firstStepAgeTick: 0,
        removeBelowAlphaAffectsBounds: false,
      },
    };
    const faded = { ...effect, ageTicks: 256 };
    expect(specialEffectAppearance(faded, nested)).toMatchObject({ alpha: 0, visible: true });
    expect(specialEffectBounds(faded, nested)).not.toBeNull();
  });
  it('draws restored fields, preloads every pose and releases expired sprites without textures', () => {
    const { world, effect, definition } = fixture();
    const restored = { ...world, specialEffects: [effect] };
    const children: any[] = [],
      parent = { addChild: (sprite: unknown) => children.push(sprite) };
    const renderer = createSpecialEffects(
      restored,
      definition,
      new Map([['assets/field.svg', {} as any]]),
      parent as any
    );
    const history = createTransformHistory(restored),
      player = history.sample(world.playerEntityId, 1)!;
    renderer.render(1, history, player, 2);
    expect(children).toHaveLength(1);
    expect(children[0].visible).toBe(true);
    expect(children[0].setFromMatrix).toHaveBeenCalledOnce();
    const poses = {
      ...visual,
      layers: [...visual.layers, { ...visual.layers[0]!, id: 'other', image: 'assets/other.svg' }],
    };
    expect(
      sceneAssetPaths(restored, { ...definition, visuals: { ...definition.visuals, specialEffects: [poses] } })
    ).toEqual(expect.arrayContaining(['assets/field.svg', 'assets/other.svg']));
    renderer.advance({ ...restored, tick: world.tick + 1, specialEffects: [] });
    expect(children[0].destroy).toHaveBeenCalledWith({ texture: false, textureSource: false });
    expect(effect.ageTicks).toBe(1);
  });
  it('interpolates a cloak fade once per committed tick and resets directly on restore', () => {
    const { world, definition } = fixture(),
      player = selectPlayerEntity(world);
    const opacity = createActorOpacity(world, definition.visuals.cloak);
    const cloaked = {
      ...world,
      tick: world.tick + 1,
      entities: world.entities.map(entity =>
        entity.id === player.id ? { ...player, specialStatus: { ...player.specialStatus, cloaked: true } } : entity
      ),
    };
    opacity.advance(cloaked);
    expect(opacity.sample(player.id, 1)).toBeCloseTo(0.9);
    opacity.advance(cloaked);
    expect(opacity.sample(player.id, 0.5)).toBeCloseTo(0.95);
    opacity.reset(cloaked);
    expect(opacity.sample(player.id, 0)).toBe(0.3);
  });
});
