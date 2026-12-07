import type { TransportRules } from '@engine/simulation/contracts/transport-rules';
import { surfaceOverlap } from '../../world/planet-overlap';

export const transport: TransportRules = Object.freeze<TransportRules>({
  canReachSurface: ({
    system,
    playerDefinitionId,
    playerPosition,
    planetPosition,
    cameraZoom,
    playerHeadingDegrees = 0,
  }) => surfaceOverlap(system, playerDefinitionId, playerPosition, planetPosition, cameraZoom, playerHeadingDegrees),
});
