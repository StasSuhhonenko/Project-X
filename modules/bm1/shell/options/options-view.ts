import type { OptionsState } from './options-controller';

export interface OptionsView {
  readonly background: 'X' | '';
  readonly cursor: 'X' | '';
  readonly quality: 'X' | '';
}

export function selectOptionsView(state: OptionsState): OptionsView {
  return {
    background: state.backgroundCaption,
    cursor: state.cursorCaption,
    quality: state.quality === 'medium' ? 'X' : '',
  };
}
