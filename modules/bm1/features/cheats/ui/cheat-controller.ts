/** UI-only state; never saved. Source release3520:86 closes for every text,
 * including unknown input. */
import { createStore } from 'zustand/vanilla';
import type { TextCommandIntent } from '@engine/simulation/contracts/text-command';
import { devFreeze } from '@engine/simulation/dev-checks';
import { stepToward } from '../../../shell/frame-step';
import { CHEAT_GROWTH as growth } from './cheat-growth';

interface CheatView {
  readonly open: boolean;
  readonly scale: number;
  readonly text: string;
  readonly revision: number;
}

export function createCheatController() {
  const store = createStore<CheatView>(() =>
    devFreeze({ open: false, scale: growth.initialScale, text: '', revision: 0 })
  );
  const commit = (next: CheatView) => store.setState(devFreeze(next), true);
  const close = () => commit({ ...store.getState(), open: false, text: '', scale: growth.initialScale });
  return Object.freeze({
    getSnapshot: store.getState,
    subscribe: (listener: () => void) => store.subscribe(listener),
    open: () => commit({ open: true, scale: growth.initialScale, text: '', revision: store.getState().revision + 1 }),
    close,
    setText: (text: string) => {
      if (!store.getState().open) return;
      if (typeof text !== 'string') throw new TypeError('Cheat text must be a string.');
      commit({ ...store.getState(), text });
    },
    advance: () => {
      const current = store.getState();
      if (!current.open || current.scale === growth.maximumScale) return;
      commit({ ...current, scale: stepToward(current.scale, growth.maximumScale, growth.growthPerFrame) });
    },
    submit: (onSubmit?: (intent: TextCommandIntent) => boolean) => {
      const current = store.getState();
      if (!current.open) return;
      try {
        onSubmit?.({ text: current.text });
      } finally {
        close();
      }
    },
  });
}
export type CheatController = ReturnType<typeof createCheatController>;
