/** Read-only captain and standing facts for module-owned status/access selectors.
 * No labels, thresholds or derived prestige belong to the host. */
import type { AppStoreState } from '../app/app-store';
import { devFreeze } from '../simulation/dev-checks';
import type { ProgressionState } from '../simulation/model/progression-schema';
import type { SystemStandingView } from './system-standing-view';

export interface ProgressionView {
  readonly captain: ProgressionState | null;
  readonly systemStanding: readonly SystemStandingView[];
}

/** Forwards the world's own read-only collections without copying. Development
 * builds freeze them, so a stray write fails in tests. */
export function selectProgressionView(state: AppStoreState): ProgressionView | null {
  const world = state.world;
  if (!world || world.status !== 'active') return null;
  return devFreeze({ captain: world.progression, systemStanding: world.lifecycle.systemStanding });
}
