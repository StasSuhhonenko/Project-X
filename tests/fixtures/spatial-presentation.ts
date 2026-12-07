/** Independent no-GPU implementation used by host contract tests. */
import type { AppStore } from '../../src/app/app-store';
import { createScenePreparation } from '../../src/app/scene-preparation';
import type { GameModule } from '../../src/content/game-module';
import type { GameModuleDefinition } from '../../src/content/schemas/game-module';
import type { SpatialPresentation } from '../../src/rendering/contracts/spatial-presentation';
import { playerGeometry } from '../../src/rendering/shared/player-geometry';
import { entityCombatGeometry } from '../../src/simulation/geometry/combat-geometry';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';

export function createTestScenes(game: GameModule, store: AppStore) {
  return createScenePreparation(createTestSpatial(game.definition), store.getState, () => 7);
}

export function createTestSpatial(definition: GameModuleDefinition): SpatialPresentation {
  return {
    projectPlayer: world => {
      const player = selectPlayerEntity(world);
      const geometry = entityCombatGeometry(definition.combatGeometry, player.definitionId, true);
      return playerGeometry(definition.viewport, geometry.size, player.location.rotationDegrees, world.cameraZoom);
    },
    prepareScene: async () => ({
      attach: async () => ({ render() {}, reset() {}, dispose() {} }),
      dispose() {},
    }),
    dispose() {},
  };
}
