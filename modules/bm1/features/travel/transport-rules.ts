import type { TransportRules } from '@engine/simulation/contracts/transport-rules';
import { devFreeze } from '@engine/simulation/dev-checks';
import { surfaceOverlap } from '../../world/planet-overlap';

export const transport: TransportRules = devFreeze<TransportRules>({
  canReachSurface: ({
    system,
    playerDefinitionId,
    playerPosition,
    planetPosition,
    cameraZoom,
    playerHeadingDegrees = 0,
  }) => surfaceOverlap(system, playerDefinitionId, playerPosition, planetPosition, cameraZoom, playerHeadingDegrees),
});
