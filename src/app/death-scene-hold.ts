/** Keep an already mounted scene briefly after death; restored dead worlds have no hold. */
import type { AppStore } from './app-store';

export function createDeathSceneHold(store: AppStore, durationMs: number) {
  let holding = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  const publish = (next: boolean) => {
    if (holding === next) return;
    holding = next;
    listeners.forEach(listener => listener());
  };
  return {
    getSnapshot: () => holding,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    activate: () => {
      const unsubscribe = store.subscribe((state, previous) => {
        if (state.sessionRevision !== previous.sessionRevision || state.screen !== 'game') {
          clearTimeout(timer);
          publish(false);
          return;
        }
        if (!durationMs || previous.world?.status !== 'active' || state.world?.status !== 'player-destroyed') return;
        publish(true);
        timer = setTimeout(() => publish(false), Math.ceil(durationMs));
      });
      return () => {
        unsubscribe();
        clearTimeout(timer);
        publish(false);
      };
    },
  };
}
