import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import type { GameStore } from './game-store';

export const GameStoreContext = createContext<GameStore | null>(null);

export function useGameStore(): GameStore {
  const store = useContext(GameStoreContext);
  if (!store) throw new Error('Game UI requires its session store.');
  return store;
}

export function useGameSelector<T>(selector: (state: ReturnType<GameStore['getState']>) => T): T {
  return useStore(useGameStore(), selector);
}
