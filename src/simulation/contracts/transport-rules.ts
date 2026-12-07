import type { SystemDefinition } from '../../content/schemas/game-module';
import type { Position } from '../model/entity-components';

export interface TransportRules {
  canReachSurface(
    context: Readonly<{
      system: SystemDefinition;
      population: number;
      playerPosition: Position;
      playerDefinitionId: number;
      planetPosition: Position;
      cameraZoom: number;
      playerHeadingDegrees?: number;
    }>
  ): boolean;
}
