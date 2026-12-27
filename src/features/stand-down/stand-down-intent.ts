import type { AppStore } from '../../app/app-store';
import { getCurrentSessionState } from '../../app/session-guard';
import { selectSelectedWorldTarget } from '../../simulation/model/world-selectors';
import type { StandDownOutcome } from './stand-down';

/** Entity IDs can recur after a restart or restore, so a request only applies
 * within the session that displayed it, and only to the selected ship. */
export function createStandDownIntent(store: AppStore, sessionRevision: number) {
  return (entityId: string): StandDownOutcome => {
    const state = getCurrentSessionState(store, 'game', sessionRevision);
    if (!state || state.world?.status !== 'active') return 'unavailable';
    if (selectSelectedWorldTarget(state.world)?.id !== entityId) return 'unavailable';
    return state.requestNpcStandDown(entityId);
  };
}
