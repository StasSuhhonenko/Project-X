/** Pending artwork and activation are independent of concrete-game assets. */
import { Sprite, Texture, TextureSource } from 'pixi.js';
import { describe, expect, it, vi } from 'vitest';
import spatial from '../../modules/demo/renderer-fixtures/pixi-spatial.json';
import { createAppStore } from '../../src/app/app-store';
import { ConstructionSiteVisualSchema } from '../../src/content/schemas/game-module';
import { createPixiSceneDefinition } from '../../src/rendering/pixi/configuration';
import { actorVisual, createConstructionSiteAnimation } from '../../src/rendering/pixi/construction-site-visual';
import { sceneAssetPaths } from '../../src/rendering/pixi/scene-asset-paths';
import { pickWorldContact, pickWorldTarget } from '../../src/rendering/pixi/world-hit-test';
import { worldToScreen } from '../../src/rendering/shared/world-camera';
import { createLifecycleDefinitions, prepareActorHit } from '../../src/simulation/features/lifecycle-hit';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { createStartConstructionIntent, selectConstructionView } from '../../src/ui/construction-view';
import { createConstructionFixture } from '../fixtures/construction-module';

describe('inert construction-site presentation', () => {
  it('centres dedicated art without a registered offset, remains unselectable and activates its scan', () => {
    const game = createConstructionFixture(),
      store = createAppStore(game);
    store.getState().startGame('surveyor');
    store.getState().selectTarget(store.getState().world!.entities.find(entity => entity.kind === 'station')!.id);
    store.getState().purchasePlan(selectConstructionView(store.getState(), game)!.offers[0]!.purchaseIntent);
    store
      .getState()
      .startConstruction(
        createStartConstructionIntent(selectConstructionView(store.getState(), game)!, 0, 'Survey Marker', null)!
      );
    const world = store.getState().world!,
      site = world.entities.find(entity => entity.kind === 'station' && entity.construction);
    if (site?.kind !== 'station') throw Error('Expected pending site.');
    const scene = createPixiSceneDefinition(game.definition, {
      ...spatial,
      visuals: {
        ...spatial.visuals,
        constructionSite: { image: 'assets/site.png', nativeSize: { width: 79, height: 84 } },
      },
    });
    expect(actorVisual(scene, site)).toMatchObject({ image: 'assets/site.png', pivot: { x: 0.5, y: 0.5 } });
    expect(sceneAssetPaths(world, scene)).toContain('assets/site.png');
    const player = selectPlayerEntity(world);
    const point = worldToScreen(site.location.position, player.location.position, scene.viewport, world.cameraZoom);
    expect(pickWorldContact(point, world, scene)).toMatchObject({ id: site.id, construction: 'pending' });
    expect(pickWorldTarget(point, world, scene)).not.toBe(site.id);
    expect(
      prepareActorHit(
        world,
        site.id,
        { kind: 'player' },
        1,
        game.catalog.getWeaponDefinition(101)!,
        player.location.position,
        world.cameraZoom,
        game.rules,
        createLifecycleDefinitions(game.catalog),
        game.definition.systems,
        game.definition.lifecycle
      )
    ).toBeNull();
  });
});

describe('construction-site animation adapter', () => {
  it('places sprites on successive display frames within a tween and skips repeated hold and wrap updates', () => {
    const image = 'assets/cart.svg';
    const nativeSize = { width: 10, height: 10 };
    const { animation } = ConstructionSiteVisualSchema.parse({
      image: 'assets/scaffold.png',
      nativeSize,
      animation: {
        frameRate: 10,
        artwork: [{ image, nativeSize }],
        layers: [
          {
            keyframes: [
              { duration: 2, tweenKind: 'none', samples: [[{ image, matrix: [1, 0, 0, 1, 2, 0] }]] },
              {
                duration: 2,
                tweenKind: 'motion',
                samples: [[{ image, matrix: [1, 0, 0, 1, 4, 0] }], [{ image, matrix: [0, 1, -1, 0, 8, 0] }]],
              },
            ],
          },
        ],
      },
    });
    // Actual raster width is half the authored width. Only the X column is doubled.
    const texture = new Texture({ source: new TextureSource({ width: 5, height: 10 }) });
    const view = createConstructionSiteAnimation(animation!, new Map([[image, texture]]));
    const scaffold = new Sprite();
    const sprite = view.container.children[0]!;
    const setFromMatrix = vi.spyOn(sprite, 'setFromMatrix');

    view.render(5000, scaffold, 1);
    view.render(5050, scaffold, 1);
    expect(sprite.x).toBe(2);
    expect(setFromMatrix).toHaveBeenCalledTimes(1);
    view.render(5150, scaffold, 1);
    expect(sprite.x).toBe(2);

    view.render(5200, scaffold, 1);
    expect(sprite.x).toBe(4);
    view.render(5225, scaffold, 1);
    expect(sprite.x).toBe(5);
    view.render(5250, scaffold, 1);
    sprite.updateLocalTransform();
    const { a, b, c, d, tx, ty } = sprite.localTransform;
    expect(a).toBeCloseTo(2 * Math.SQRT1_2);
    expect(b).toBeCloseTo(2 * Math.SQRT1_2);
    expect(c).toBeCloseTo(-Math.SQRT1_2);
    expect(d).toBeCloseTo(Math.SQRT1_2);
    expect([tx, ty]).toEqual([6, 0]);

    view.render(5300, scaffold, 1);
    view.render(5350, scaffold, 1);
    expect(sprite.x).toBe(8);
    expect(setFromMatrix).toHaveBeenCalledTimes(6);
    view.render(5400, scaffold, 1);
    expect(sprite.x).toBe(2);
    expect(setFromMatrix).toHaveBeenCalledTimes(7);
  });
});
