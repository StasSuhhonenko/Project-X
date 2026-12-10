import type { GameStore } from './game-store';

/** Read the latest actions at activation, including after a session reset. */
export function gameIntent(store: GameStore) {
  return {
    newGame: () => store.getState().startNewGame(),
    continueGame: () => {
      void store.getState().continueGame();
    },
    select: (id: string | null) => store.getState().select(id),
    cursorWorld: store.getState().setCursorWorld,
    interact: () => store.getState().interact(),
    buy: (quantity: number | 'max') => store.getState().buy(quantity),
    sell: (quantity: number | 'all') => store.getState().sell(quantity),
    save: () => {
      void store.getState().save();
    },
  };
}
