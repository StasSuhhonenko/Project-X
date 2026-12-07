/** Explicit adapter configuration for rendering tests. These fixtures never
 * enter headless content parsing or selected product code. */
import bm1 from '../../modules/bm1/public/game/spatial.json';
import demo from '../../modules/demo/renderer-fixtures/pixi-spatial.json';
import type { GameModuleDefinition } from '../../src/content/schemas/game-module';
import { createPixiSceneDefinition } from '../../src/rendering/pixi/configuration';

export function withPixi(definition: GameModuleDefinition) {
  const fixture = definition.id === 'bm1' ? bm1 : demo;
  return createPixiSceneDefinition(definition, {
    ...fixture,
    moduleId: definition.id,
    moduleVersion: definition.version,
    viewport: { ...fixture.viewport, ...definition.viewport },
  });
}
