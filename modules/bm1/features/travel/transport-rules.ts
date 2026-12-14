import type { TransportRules } from '@engine/simulation/contracts/transport-rules';
import { devFreeze } from '@engine/simulation/dev-checks';
import { surfaceOverlap } from '../../world/planet-overlap';
import { overlapsWormhole, WORMHOLE_TRANSPORT_MESSAGE } from './local-travel';

export const transport: TransportRules = devFreeze<TransportRules>({
  interactWithLocalObject: facts =>
    overlapsWormhole(facts) ? { code: 'surface-mission', message: WORMHOLE_TRANSPORT_MESSAGE } : null,
  canReachSurface: ({
    system,
    playerDefinitionId,
    playerPosition,
    planetPosition,
    cameraZoom,
    playerHeadingDegrees = 0,
  }) => surfaceOverlap(system, playerDefinitionId, playerPosition, planetPosition, cameraZoom, playerHeadingDegrees),
});
