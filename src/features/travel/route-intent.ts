import type { AppStore } from '../../app/app-store';
import { getCurrentSessionState } from '../../app/session-guard';
import { devFreeze } from '../../simulation/dev-checks';
import { selectPlayerEntity } from '../../simulation/model/world-state';
import type { RouteView } from './route-view';

/** A map callback can act only on the session, system, and selection it displayed. */
export function createRouteIntents(
  store: AppStore,
  route: RouteView | null,
  sessionRevision: number,
  isBusy: () => boolean,
  depart: () => void
) {
  const currentRouteState = () => {
    const state = getCurrentSessionState(store, 'game', sessionRevision);
    if (!route || isBusy() || state?.world?.status !== 'active') return null;
    if (selectPlayerEntity(state.world).location.systemId !== route.systemId) return null;
    if (state.world.selectedDestinationSystemId !== route.destinationSystemId) return null;
    return state;
  };
  const validDestination = (systemId: number) =>
    route !== null &&
    systemId !== route.systemId &&
    route.destinations.some(destination => destination.systemId === systemId);
  return devFreeze({
    onSelectDestination: (systemId: number | null) => {
      const state = currentRouteState();
      if (!state || (systemId !== null && !validDestination(systemId))) return;
      state.selectDestination({ destinationSystemId: systemId });
    },
    onDepart: () => {
      if (currentRouteState() && route?.destinationSystemId != null) depart();
    },
    onDepartTo: (systemId: number) => {
      const state = currentRouteState();
      if (!state || !validDestination(systemId)) return;
      state.selectDestination({ destinationSystemId: systemId });
      depart();
    },
  });
}
