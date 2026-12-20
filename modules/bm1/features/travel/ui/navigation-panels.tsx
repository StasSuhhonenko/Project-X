/** Map controls are exposed only after both map and current-vessel travel ink
 * decode. Accepted departure can therefore keep its original audio/pose epoch. */
import type { ComponentProps } from 'react';
import { playerHull, playerHullAsset } from '../../../shell/artwork/player-hull-art';
import { viewportAsset } from '../../../shell/viewport/viewport-content';
import { asteroidMapAsset, mapAsset, mapAssets } from './map/map-content';
import { MapPresentation } from './map/map-presentation';
import { travelAsset, travelContent } from './travel-content';
import { TravelPresentation } from './travel-presentation';

interface NavigationProps {
  readonly map: ComponentProps<typeof MapPresentation>;
  readonly travel: ComponentProps<typeof TravelPresentation>;
  readonly playerDefinitionId: number;
}
export function navigationAssets({ playerDefinitionId }: NavigationProps) {
  return navigationVesselAssets(playerDefinitionId);
}
/** Map and travel ink for one player vessel; shared with local preparation. */
export function navigationVesselAssets(playerDefinitionId: number) {
  const hull = playerHull(playerDefinitionId);
  return [
    ...mapAssets.map(mapAsset),
    asteroidMapAsset,
    travelAsset(travelContent.arrival),
    ...travelContent.poses.map(pose => travelAsset(pose.file)),
    ...(hull ? [playerHullAsset(hull)] : []),
    viewportAsset('viewport-arrival-panel.svg'),
  ];
}
export function NavigationPanels({ map, travel }: NavigationProps) {
  return (
    <>
      <MapPresentation {...map} />
      <TravelPresentation {...travel} />
    </>
  );
}
