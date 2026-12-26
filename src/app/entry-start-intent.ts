/** Bind entry commits to the menu/session that supplied the preview. */
import type { EntryPresentationProps } from '../ui/entry-presentation';
import type { AppStore } from './app-store';
import type { SaveSession } from './save-session';
import { getCurrentSessionState } from './session-guard';

/** Restored/restarted sessions cannot be replaced by a retained preview handle.
 * The save session decides first whether the new game gets a slot or is refused. */
export function createEntryStartIntent(
  store: AppStore,
  sessionRevision: number,
  startNewGame: SaveSession['startNewGame'] = start => {
    start();
    return Promise.resolve();
  }
): EntryPresentationProps['onStart'] {
  return (startId, identity) => {
    void startNewGame(() => {
      const state = getCurrentSessionState(store, 'main-menu', sessionRevision);
      if (!state) return false;
      state.startGame(startId, identity);
      return true;
    });
  };
}
