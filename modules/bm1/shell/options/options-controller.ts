import { createStore } from 'zustand/vanilla';
import { devFreeze } from '@engine/simulation/dev-checks';

export type Option = 'background' | 'cursor' | 'quality';
export interface OptionsState {
  readonly backgroundCaption: 'X' | '';
  readonly backgroundVisible: boolean;
  readonly cursorCaption: 'X' | '';
  readonly cursorAttached: boolean;
  readonly quality: 'high' | 'medium';
}

/** Client-lifetime presentation state, deliberately absent from browser storage
 * and saved worlds. Captions need not agree with effects: restoring the arrow
 * enables the background without updating its caption. */
export function createOptionsController() {
  const store = createStore<OptionsState>(() =>
    devFreeze({
      backgroundCaption: 'X',
      backgroundVisible: true,
      cursorCaption: '',
      cursorAttached: false,
      quality: 'high',
    })
  );
  const commit = (state: OptionsState) => store.setState(devFreeze(state), true);
  return Object.freeze({
    getSnapshot: store.getState,
    subscribe: (listener: () => void) => store.subscribe(listener),
    toggle: (option: Option) => {
      const state = store.getState();
      if (option === 'background') {
        const enabled = state.backgroundCaption !== 'X';
        commit({ ...state, backgroundCaption: enabled ? 'X' : '', backgroundVisible: enabled });
        return;
      }
      if (option === 'cursor') {
        const attached = state.cursorCaption !== '';
        commit({
          ...state,
          cursorCaption: attached ? '' : 'X',
          cursorAttached: attached,
          backgroundVisible: attached || state.backgroundVisible,
        });
        return;
      }
      if (option === 'quality') {
        commit({ ...state, quality: state.quality === 'high' ? 'medium' : 'high' });
        return;
      }
      throw new Error('Unknown display option.');
    },
    /** The source reset always reattaches the arrow, even after Options turned
     * it off. It leaves the caption and background untouched. */
    sourceCursorAttached: () => {
      const state = store.getState();
      if (!state.cursorAttached) commit({ ...state, cursorAttached: true });
    },
  });
}
export type OptionsController = ReturnType<typeof createOptionsController>;
