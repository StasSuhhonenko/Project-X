import type { AppStore } from '../../app/app-store';
import { getCurrentSessionState } from '../../app/session-guard';

/** A displayed asteroid belongs to one session and visit. Preparation and transitions lock releases. */
export function createAsteroidIntents(store: AppStore, sessionRevision: number, isBusy: () => boolean) {
  const visitId = store.getState().world?.asteroids?.visitId;
  return {
    onRelease: (asteroidId: string): boolean => {
      const state = getCurrentSessionState(store, 'game', sessionRevision);
      if (!visitId || isBusy() || state?.world?.asteroids?.visitId !== visitId) return false;
      return state.releaseAsteroid(asteroidId);
    },
  };
}
