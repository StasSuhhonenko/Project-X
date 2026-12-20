/** Module-owned decoration and adapter choice; independent cosmetic randomness
 * is supplied once by the host request and never consumes gameplay RNG. */
import { Container } from 'pixi.js';
import type { PixiSceneDefinition as GameModuleDefinition } from '@engine/rendering/pixi/configuration';
import { createPixiSpatialPresentation } from '@engine/rendering/pixi/spatial-presentation';
import { devFreeze } from '@engine/simulation/dev-checks';
import type { CargoPodEffects } from '../features/trade/ui/cargo-pod-effects';
import { prepareCargoPodLayer } from '../features/trade/ui/cargo-pod-layer';
import type { OptionsController } from './options/options-controller';
import { prepareAsteroidLayer } from './viewport/asteroid-layer';
import { prepareLocalRouteLayer } from './viewport/local-route-layer';
import { createSunPlacement } from './viewport/sun-placement';
import { backgroundFile, viewportAsset, viewportContent } from './viewport/viewport-content';

export function createSpatialPresentation(
  definition: GameModuleDefinition,
  cargoPods?: CargoPodEffects,
  options?: OptionsController
) {
  const spatial = createPixiSpatialPresentation(definition, {
    sceneLayer: request => {
      const route = prepareLocalRouteLayer(request.world, definition);
      const asteroids = prepareAsteroidLayer(request.world, definition);
      const preparedLayers = [route, ...(cargoPods ? [prepareCargoPodLayer(request.world, cargoPods)] : []), asteroids];
      return {
        assets: preparedLayers.flatMap(layer => layer.assets),
        create: context => {
          // Each child owns its container; disposing one cannot destroy its sibling.
          const layers = preparedLayers.map(prepared => {
            const container = new Container();
            context.container.addChild(container);
            return { layer: prepared.create({ ...context, container }), container };
          });
          return {
            render: frame => layers.forEach(({ layer }) => layer.render(frame)),
            reset: world => layers.forEach(({ layer }) => layer.reset(world)),
            pointer: (kind, point, event) =>
              [...layers].reverse().some(({ layer }) => layer.pointer?.(kind, point, event) ?? false),
            dispose: () =>
              layers.forEach(({ layer, container }) => {
                layer.dispose();
                if (!container.destroyed) container.destroy({ children: true });
              }),
          };
        },
      };
    },
    clearColor: '#000000',
    backgroundImageForSystem: systemId =>
      options?.getSnapshot().backgroundVisible === false ? undefined : viewportAsset(backgroundFile(systemId)),
    parallaxLayersForSystem: (_systemId, seed) => {
      if (options?.getSnapshot().backgroundVisible === false) return [];
      const sun = viewportContent.sun;
      return [
        devFreeze({
          image: viewportAsset(sun.file),
          ...createSunPlacement(seed),
          width: sun.width,
          height: sun.height,
          parallax: sun.parallax,
        }),
      ];
    },
  });
  return {
    ...spatial,
    dispose: () => {
      cargoPods?.dispose();
      spatial.dispose();
    },
  };
}
