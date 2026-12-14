/** Wormhole rules from Symbol 145; gameplay reads the composed parent bounds. */
import type { LocalRouteObjectFacts, LocalRouteRules } from '@engine/features/travel/local-route-rules';
import { devFreeze } from '@engine/simulation/dev-checks';
import { PLAYER_STAGE_ANCHOR, rotatedHullBounds, worldToSourceStage } from '../../world/source-geometry';
import { missionData } from '../missions/mission-data';
import { specialLocationArt } from './local-travel-content';

export const WORMHOLE_NAVIGATION_MESSAGE =
  'You do not have enough navigational experience to survive the trip through this wormhole. 200+ experience needed.';
export const WORMHOLE_TRANSPORT_MESSAGE =
  'You transport an away team into the wormhole. Their last communication is their screams as they emerge from the other side into open space.';

/** Inclusive displayed parent/player AABBs, matching the source clip hitTest. */
export function overlapsWormhole(facts: LocalRouteObjectFacts): boolean {
  const hull = missionData.entities.find(row => row.id === facts.playerDefinitionId);
  if (!hull) return false;
  const player = rotatedHullBounds(hull.width, hull.height, facts.playerHeadingDegrees, facts.cameraZoom);
  const parent = specialLocationArt.wormhole.layers.map(layer => {
    const radians = ((facts.ageTicks % 360) * layer.rotationDegreesPerTick * Math.PI) / 180;
    const cosine = Math.cos(radians),
      sine = Math.sin(radians);
    const corners = [0, 1].flatMap(x =>
      [0, 1].map(y => {
        const localX = (x - layer.pivot.x) * layer.nativeSize.width;
        const localY = (y - layer.pivot.y) * layer.nativeSize.height;
        const transformedX = layer.transform.a * localX + layer.transform.c * localY;
        const transformedY = layer.transform.b * localX + layer.transform.d * localY;
        return {
          x: layer.transform.tx + cosine * transformedX - sine * transformedY,
          y: layer.transform.ty + sine * transformedX + cosine * transformedY,
        };
      })
    );
    return {
      left: Math.min(...corners.map(point => point.x)),
      right: Math.max(...corners.map(point => point.x)),
      top: Math.min(...corners.map(point => point.y)),
      bottom: Math.max(...corners.map(point => point.y)),
    };
  });
  const scale = facts.object.aperturePercent / 100 / facts.cameraZoom;
  const center = worldToSourceStage(facts.position, facts.playerPosition, facts.cameraZoom);
  return (
    center.x + Math.min(...parent.map(row => row.left)) * scale <= PLAYER_STAGE_ANCHOR.x + player.width / 2 &&
    center.x + Math.max(...parent.map(row => row.right)) * scale >= PLAYER_STAGE_ANCHOR.x - player.width / 2 &&
    center.y + Math.min(...parent.map(row => row.top)) * scale <= PLAYER_STAGE_ANCHOR.y + player.height / 2 &&
    center.y + Math.max(...parent.map(row => row.bottom)) * scale >= PLAYER_STAGE_ANCHOR.y - player.height / 2
  );
}

const aperture = { minimumPercent: 20, stepPercent: 10 };
export const localRoutes: LocalRouteRules = devFreeze<LocalRouteRules>({
  objects: [47, 51].map(systemId => ({
    id: 'wormhole',
    systemId,
    positionOffset: { x: -3000, y: -3000 },
    initialAperturePercent: 100,
    aperture,
  })),
  stationStructureDefinitionIds: [85],
  updateAperture: facts => {
    const overlapping = overlapsWormhole(facts);
    const currentPercent = facts.object.aperturePercent;
    return {
      aperturePercent: overlapping
        ? Math.min(100, currentPercent + aperture.stepPercent)
        : Math.max(aperture.minimumPercent, currentPercent - aperture.stepPercent),
      opened: overlapping && currentPercent === aperture.minimumPercent,
    };
  },
  resolveRelease: facts => {
    // Symbol 145 opens a type-13 report (loadcomm) for this refusal; it is not an away-team beam.
    if ((facts.progression?.experience.navigation ?? 0) < 200)
      return { kind: 'refused', notice: { code: 'local-route-refused', message: WORMHOLE_NAVIGATION_MESSAGE } };
    if (facts.object.aperturePercent <= 50) return { kind: 'unavailable' };
    return { kind: 'route', destinationSystemId: facts.systemId === 47 ? 51 : 47 };
  },
});
