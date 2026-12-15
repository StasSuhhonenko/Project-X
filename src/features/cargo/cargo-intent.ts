import type { AppStore } from '../../app/app-store';
import { getCurrentSessionState } from '../../app/session-guard';
import type { CargoDiscardIntent } from './cargo-discard';

export function createCargoDiscardIntent(store: AppStore, sessionRevision: number) {
  const planetId = store.getState().world?.entities.find(entity => entity.kind === 'planet')?.id;
  return (intent: CargoDiscardIntent) => {
    const state = getCurrentSessionState(store, 'game', sessionRevision);
    if (!planetId || !state?.world?.entities.some(entity => entity.id === planetId)) return null;
    return state?.discardCargo(intent) ?? null;
  };
}
