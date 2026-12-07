/** Test-only composition of separately validated gameplay and Pixi documents.
 * Authoring conveniences here let adapter tests vary skins without changing
 * authoritative geometry. Product code has no combined-document parser. */
import bm1 from '../../modules/bm1/public/game/module.json';
import bm1Spatial from '../../modules/bm1/public/game/spatial.json';
import demo from '../../modules/demo/public/game/module.json';
import demoSpatial from '../../modules/demo/renderer-fixtures/pixi-spatial.json';
import { createGameModule } from '../../src/content/game-module';
import { createPixiSceneDefinition } from '../../src/rendering/pixi/configuration';
import type { GameRules } from '../../src/simulation/contracts/game-rules';

export const demoRenderingSource = {
  ...demo,
  visuals: demoSpatial.visuals,
  starField: demoSpatial.starField,
  viewport: { ...demoSpatial.viewport, zoom: { ...demoSpatial.viewport.zoom, levels: demo.gameplayZoomLevels } },
};
export const bm1RenderingSource = {
  ...bm1,
  visuals: bm1Spatial.visuals,
  starField: bm1Spatial.starField,
  viewport: { ...bm1Spatial.viewport, zoom: { ...bm1Spatial.viewport.zoom, levels: bm1.gameplayZoomLevels } },
};

export function createRenderingFixture(input: unknown, rules: GameRules) {
  const authored = input as typeof demoRenderingSource;
  const { visuals, starField, viewport, ...gameplay } = authored;
  const game = createGameModule({ ...gameplay, viewport: { width: viewport.width, height: viewport.height } }, rules);
  const { levels: _levels, ...cameraZoom } = viewport.zoom;
  const config = {
    schemaVersion: 4,
    moduleId: game.definition.id,
    moduleVersion: game.definition.version,
    visuals,
    starField,
    viewport: { ...viewport, zoom: cameraZoom },
  };
  // An absent field must be absent on the strict publication boundary.
  return { ...game, definition: createPixiSceneDefinition(game.definition, config) };
}
