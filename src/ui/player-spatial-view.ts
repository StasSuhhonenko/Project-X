/** Logical viewport geometry of the player, independent of DOM scale and DPR. */
import type { AppStoreState } from '../app/app-store';
import type { SpatialPresentation } from '../rendering/contracts/spatial-presentation';

export interface PlayerSpatialView {
  /** Committed clockwise heading in degrees, zero up. */
  readonly headingDegrees: number;
  /** Sprite registration point in logical viewport pixels. */
  readonly x: number;
  readonly y: number;
  /** Unrotated displayed dimensions, already divided by zoom. */
  readonly width: number;
  readonly height: number;
  /** Axis-aligned dimensions after rotation, in logical viewport pixels. */
  readonly boundsWidth: number;
  readonly boundsHeight: number;
  readonly zoom: number;
}

/** Optional committed-snapshot geometry supplied by the selected presentation. */
export function selectPlayerSpatialView(
  state: AppStoreState,
  projectPlayer: SpatialPresentation['projectPlayer']
): PlayerSpatialView | null {
  if (!state.world || state.world.status !== 'active') return null;
  return projectPlayer?.(state.world) ?? null;
}
