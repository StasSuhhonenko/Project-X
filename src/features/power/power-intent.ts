/** Bind a power release to the displayed session and visit. */
import type { AppStore } from '../../app/app-store';
import { getCurrentSessionState } from '../../app/session-guard';
import type { PowerAllocationIntent } from './power-state';

export function createPowerAllocationIntent(store: AppStore, sessionRevision: number) {
  const planetId = store.getState().world?.entities.find(entity => entity.kind === 'planet')?.id;
  return (intent: PowerAllocationIntent): boolean => {
    const state = getCurrentSessionState(store, 'game', sessionRevision);
    if (!planetId || !state?.world?.entities.some(entity => entity.id === planetId)) return false;
    return state.setPowerAllocation(intent);
  };
}
