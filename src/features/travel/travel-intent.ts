import type { AppStore } from '../../app/app-store';
import { selectPlayerEntity } from '../../simulation/model/world-state';
import type { TravelPresentationView } from './travel-presentation-view';

/** A retained Continue handle acknowledges only its own ready operation/session. */
export function createTravelDismissIntent(
  store: AppStore,
  displayed: TravelPresentationView | null,
  sessionRevision: number,
  current: () => TravelPresentationView | null,
  blocked: () => boolean,
  dismiss: () => void
): () => void {
  return () => {
    if (!displayed || current() !== displayed || blocked()) return;
    const state = store.getState();
    if (state.sessionRevision !== sessionRevision || !state.world) return;
    if (selectPlayerEntity(state.world).location.systemId !== displayed.destinationSystemId) return;
    dismiss();
  };
}
