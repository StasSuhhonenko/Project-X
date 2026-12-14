/** Module-owned decoration and adapter choice; independent cosmetic randomness
 * is supplied once by the host request and never consumes gameplay RNG. */
import type { PixiSceneDefinition as GameModuleDefinition } from '@engine/rendering/pixi/configuration';
import { createPixiSpatialPresentation } from '@engine/rendering/pixi/spatial-presentation';
import { devFreeze } from '@engine/simulation/dev-checks';
import { prepareLocalRouteLayer } from './viewport/local-route-layer';
import { createSunPlacement } from './viewport/sun-placement';
import { backgroundFile, viewportAsset, viewportContent } from './viewport/viewport-content';

export function createSpatialPresentation(definition: GameModuleDefinition) {
  return createPixiSpatialPresentation(definition, {
    sceneLayer: request => prepareLocalRouteLayer(request.world, definition),
    backgroundImageForSystem: systemId => viewportAsset(backgroundFile(systemId)),
    parallaxLayersForSystem: (_systemId, seed) => {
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
}
