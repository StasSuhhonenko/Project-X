import type { AppStore } from '../../app/app-store';
import { getCurrentSessionState } from '../../app/session-guard';
import { devFreeze } from '../../simulation/dev-checks';
import type { ContractOfferRef } from './mission-state';
import type { MissionView } from './mission-view';

export function createMissionIntents(store: AppStore, view: MissionView | null, sessionRevision: number) {
  // Boarding can run without a mission view. The planet ID ties Transport to
  // the visit that displayed it, even when two visits use the same seed.
  const planetId = store.getState().world?.entities.find(entity => entity.kind === 'planet')?.id;
  const currentVisitState = () => {
    const state = getCurrentSessionState(store, 'game', sessionRevision);
    if (!state?.world) return null;
    if (!view) {
      return state.world.entities.some(entity => entity.kind === 'planet' && entity.id === planetId) ? state : null;
    }
    const visit = state.world.missions;
    if (visit?.visitEntityId !== view.visitEntityId || visit.systemId !== view.systemId || visit.seed !== view.seed)
      return null;
    return state;
  };
  const hasOffer = (ref: ContractOfferRef) =>
    view?.offers.some(
      ({ ref: shown }) =>
        shown.visitEntityId === ref.visitEntityId &&
        shown.systemId === ref.systemId &&
        shown.seed === ref.seed &&
        shown.kind === ref.kind &&
        shown.stationId === ref.stationId
    );
  return devFreeze({
    acceptContract: (ref: ContractOfferRef) => {
      const state = currentVisitState();
      return state !== null && hasOffer(ref) === true && state.acceptContract(ref);
    },
    negotiateContract: (ref: ContractOfferRef) => {
      const state = currentVisitState();
      return state !== null && hasOffer(ref) === true && state.negotiateContract(ref);
    },
    /** The host passes its replacement lifecycle so a reward refit can preload art;
     * the visit guard still applies to every route. */
    transportToSurface: (run?: () => boolean) => {
      const state = currentVisitState();
      if (!state) return false;
      return run ? run() : state.transportToSurface();
    },
  });
}
