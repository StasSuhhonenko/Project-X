import type { SystemDefinition } from '../../content/schemas/game-module';
import type { LocalRouteObjectFacts } from '../../features/travel/local-route-rules';
import type { Position, UnsequencedNotice } from '../model/entity-components';

export interface TransportRules {
  interactWithLocalObject?(facts: LocalRouteObjectFacts): UnsequencedNotice | null;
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
