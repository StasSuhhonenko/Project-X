import type { AppScreen, AppStore, AppStoreState } from './app-store';

/** A callback can outlive the screen or session that created it. Return the
 * snapshot it can act on only while both still match. */
export function getCurrentSessionState(store: AppStore, screen: AppScreen, sessionRevision: number): AppStoreState | null {
  const state = store.getState();
  return state.screen === screen && state.sessionRevision === sessionRevision ? state : null;
}
