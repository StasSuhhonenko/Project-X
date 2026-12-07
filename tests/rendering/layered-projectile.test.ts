/** Independent layered shots verify display composition/lifetime with real
 * Pixi/Three math and no GPU. The demo still omits the optional layer contract. */
import { Container, Sprite, Texture } from 'pixi.js';
import { Group } from 'three';
import { describe, expect, it } from 'vitest';
import threeData from '../../modules/demo/public/game/spatial.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createProjectileEffects } from '../../src/rendering/pixi/projectile-effects';
import { sceneAssetPaths } from '../../src/rendering/pixi/scene-asset-paths';
import { ProjectileBitmapLayerSchema } from '../../src/rendering/shared/projectile-visual';
import { createTransformHistory } from '../../src/rendering/shared/transform-history';
import { validateThreeConfiguration } from '../../src/rendering/three/configuration';
import { createThreeEffects } from '../../src/rendering/three/effects';
import { ProjectileStateSchema } from '../../src/simulation/model/projectile-state';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { createRenderingFixture, demoRenderingSource } from '../fixtures/rendering-module';

const layer = ProjectileBitmapLayerSchema.parse({
  image: 'assets/layer.svg',
  nativeSize: { width: 10, height: 20 },
  logicalSize: { width: 5, height: 10 },
  pivot: { x: 0.4, y: 0.3 },
  bitmapTransform: [0.5, 0.1, -0.2, 0.5, -2, 3],
});
function setup(count: number) {
  const game = createRenderingFixture(demoRenderingSource, rules);
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  const base = store.getState().world!,
    player = selectPlayerEntity(base);
  const shot = ProjectileStateSchema.parse({
    id: 'entity-99',
    emitterEntityId: player.id,
    emitterDefinitionId: player.definitionId,
    weaponDefinitionId: 102,
    targetEntityId: null,
    systemId: player.location.systemId,
    position: player.location.position,
    rotationDegrees: 90,
    launchSpeedPerFrame: 0,
    spawnedTick: base.tick,
    ageTicks: 0,
    impactAgeTicks: null,
  });
  const source = game.definition.visuals.weaponProjectiles.find(item => item.weaponDefinitionId === 102)!;
  const layers = Array.from({ length: count }, (_, i) => ({
    ...layer,
    bitmapTransform: [0.5, 0.1, -0.2, 0.5, -2 + i * 10, 3] as const,
  }));
  const visual = {
    ...source,
    impactFrames: [{ ...source, image: 'assets/impact.svg', firstImpactAgeTicks: 1 }],
    ...(count > 1 ? { layers } : {}),
  };
  const definition = { ...game.definition, visuals: { ...game.definition.visuals, weaponProjectiles: [visual] } };
  const world = { ...base, projectiles: [shot] };
  return { base, world, player, definition, visual, layers };
}
describe('layered projectile rendering', () => {
  it.each([1, 2, 3, 4])('draws %d placements in one ordered shot group and retires them on impact/removal', count => {
    const { base, world, player, definition, visual, layers } = setup(count);
    const textures = new Map(
      [visual.image, ...visual.impactFrames.map(frame => frame.image), layer.image].map(path => [path, Texture.EMPTY])
    );
    const effects = createProjectileEffects(world, definition, textures);
    effects.render(1, { ...player.location.position, rotationDegrees: 0 }, 2);
    expect(effects.container.children).toHaveLength(1);
    const group = effects.container.children[0] as Container;
    expect(group.children).toHaveLength(count);
    expect(group.scale.x).toBe(0.5);
    expect(group.rotation).toBeCloseTo(Math.PI / 2);
    if (count > 1)
      group.children.forEach((child, index) => {
        const matrix = (child as Sprite).position;
        expect(matrix.x).toBe(layers[index]!.bitmapTransform[4]);
        expect(matrix.y).toBe(3);
      });
    effects.advance({
      ...world,
      tick: world.tick + 1,
      projectiles: world.projectiles.map(shot => ({ ...shot, impactAgeTicks: 0 })),
    });
    effects.render(1, { ...player.location.position, rotationDegrees: 0 }, 1);
    expect(group.visible).toBe(false);
    const impactAge = visual.impactFrames[0]!.firstImpactAgeTicks;
    effects.advance({
      ...world,
      tick: world.tick + 2,
      projectiles: world.projectiles.map(shot => ({ ...shot, impactAgeTicks: impactAge })),
    });
    effects.render(1, { ...player.location.position, rotationDegrees: 0 }, 1);
    expect(group.visible).toBe(true);
    expect(group.children).toHaveLength(1);
    effects.reset(base);
    expect(effects.container.children).toHaveLength(0);
    effects.container.destroy({ children: true });
  });
  it('preloads every layer and rejects missing textures at rendering', () => {
    const { world, player, definition } = setup(4);
    expect(sceneAssetPaths(world, definition)).toContain(layer.image);
    const effect = createProjectileEffects(world, definition, new Map());
    expect(() => effect.render(1, { ...player.location.position, rotationDegrees: 0 }, 1)).toThrow('not preloaded');
    effect.container.destroy({ children: true });
  });
  it('rejects malformed authored layer transforms at the schema boundary', () => {
    expect(() => ProjectileBitmapLayerSchema.parse({ ...layer, bitmapTransform: [1, 0, 0, 1, Infinity, 0] })).toThrow();
    expect(() => ProjectileBitmapLayerSchema.parse({ ...layer, image: '../outside.png' })).toThrow();
  });
  it.each([1, 4])('keeps Three geometry proxies at all %d authored centers and disposes old layers', count => {
    const { base, world, layers, definition } = setup(count);
    const config = validateThreeConfiguration(definition, {
      ...threeData,
      weapons: threeData.weapons.map(weapon =>
        weapon.weaponDefinitionId === 102 && count > 1 ? { ...weapon, projectileLayers: layers } : weapon
      ),
    });
    const parent = new Group(),
      history = createTransformHistory(world);
    const effects = createThreeEffects(world, definition, config, parent);
    effects.render(1, history);
    expect(parent.children).toHaveLength(count);
    if (count > 1) expect(parent.children[1]!.position.z - parent.children[0]!.position.z).toBeCloseTo(10);
    effects.advance({
      ...world,
      tick: world.tick + 1,
      projectiles: world.projectiles.map(shot => ({ ...shot, impactAgeTicks: 0 })),
    });
    effects.render(1, history);
    expect(parent.children).toHaveLength(1);
    effects.reset(base);
    effects.render(1, createTransformHistory(base));
    expect(parent.children).toHaveLength(0);
    effects.dispose();
  });
});
