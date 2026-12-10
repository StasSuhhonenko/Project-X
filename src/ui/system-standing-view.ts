/** System standing, owned by simulation; no progression formula lives here. */
import type { AppStoreState } from '../app/app-store';
import { selectPlayerEntity } from '../simulation/model/world-state';

export interface SystemStandingView {
  readonly systemId: number;
  readonly value: number;
}

/** Read the requested standing scope, defaulting to the current system. */
export function selectSystemStandingView(state: AppStoreState, systemId?: number): SystemStandingView | null {
  const world = state.world;
  if (!world || world.status !== 'active') return null;
  const scope = systemId ?? selectPlayerEntity(world).location.systemId;
  const standing = world.lifecycle.systemStanding.find(value => value.systemId === scope);
  return standing ?? null;
}
