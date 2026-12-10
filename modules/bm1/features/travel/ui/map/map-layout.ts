/** Authenticated UI-21 coordinate and source handler owners. Stage pixels;
 * presentation progression is sampled at module FPS, not native Flash playback. */
import { devFreeze } from '@engine/simulation/dev-checks';

export const MAP_LAYOUT = devFreeze({
  stageWidth: 600,
  stageHeight: 450,
  parentX: 303,
  parentY: 110,
  initialScale: 0,
  maximumScale: 100,
  growthPerFrame: 20,
  closeOffset: 66262,
  blockerOffset: 771,
  currentArtworkX: 235.1,
  currentArtworkY: 189.35,
  markerFrame: 1,
  maskLeft: -248.1,
  maskTop: -110.05,
  maskRight: 248.05,
  maskBottom: 312.05,
});
