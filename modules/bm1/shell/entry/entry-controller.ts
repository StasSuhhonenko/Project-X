/** Per-mounted-entry presentation state. No simulation, browser storage, clocks
 * or legacy globals are retained here. Returning from preview intentionally
 * restores the recovered neutral choice rather than resuming a prior faction. */
import { createStore } from 'zustand/vanilla';
import { devFreeze } from '@engine/simulation/dev-checks';
import { instructionPage } from './instructions-content';

/** Every route and selection the entry can display, for whole-entry preparation. */
export const entryRoutes = devFreeze(['menu', 'options', 'keys', 'saved', 'start', 'preview', 'instructions'] as const);
export const entrySelections = devFreeze([
  'neutral-entry',
  'neutral',
  'earth',
  'klingon',
  'ferengi',
  'romulan',
  'cardassian',
  'gul',
  'dominion',
  'borg',
  'vulcan',
] as const);
export type EntryRoute = (typeof entryRoutes)[number];
export type EntrySelection = (typeof entrySelections)[number];

interface EntryView {
  readonly route: EntryRoute;
  readonly selection: EntrySelection;
  /** Tutorial page shown on the Instructions route, counted from 1. Every
   * route change resets it, so Instructions always opens on its first page. */
  readonly instructionsPage: number;
}

function isEntrySelection(value: unknown): value is EntrySelection {
  return entrySelections.some(selection => selection === value);
}

/** The source guards only the release gesture for these alternate choices. */
const requiresShiftRelease = (selection: EntrySelection) =>
  selection === 'gul' || selection === 'dominion' || selection === 'borg';
/** The two neutral requests deliberately retain distinct save/restart identities.
 * Selection/preview never creates a world; only Engage sends this immutable ID. */
const startIds = {
  'neutral-entry': 'neutral-entry',
  neutral: 'neutral-humanoid',
  earth: 'earth-officer',
  klingon: 'klingon-warrior',
  ferengi: 'ferengi-merchant',
  romulan: 'romulan-soldier',
  cardassian: 'cardassian-minion',
  gul: 'cardassian-gul',
  dominion: 'dominion-soldier',
  borg: 'borg',
  vulcan: 'vulcan-explorer',
} as const;
export function entryStartId(selection: EntrySelection) {
  if (!isEntrySelection(selection)) throw new Error('Invalid entry selection.');
  return startIds[selection];
}
/** A missing definition may still be previewed as source ink, but cannot become
 * a host request. The host independently revalidates every published start ID. */
export function entryStartRequest(selection: EntrySelection, starts: readonly { readonly id: string }[]) {
  const startId = entryStartId(selection);
  return starts.some(start => start.id === startId) ? startId : null;
}
export function createEntryController() {
  const store = createStore<EntryView>(() =>
    devFreeze({ route: 'menu', selection: 'neutral-entry', instructionsPage: 1 })
  );
  const commit = (route: EntryRoute, selection: EntrySelection, instructionsPage = 1) =>
    store.setState(devFreeze({ route, selection, instructionsPage }), true);
  return Object.freeze({
    getSnapshot: store.getState,
    subscribe: (listener: () => void) => store.subscribe(listener),
    open: (route: Exclude<EntryRoute, 'preview'>) => {
      if (!entryRoutes.some(candidate => candidate !== 'preview' && candidate === route))
        throw new Error('Invalid entry route.');
      commit(route, route === 'start' ? 'neutral-entry' : store.getState().selection);
    },
    choose: (selection: EntrySelection) => {
      if (store.getState().route !== 'start' || requiresShiftRelease(selection)) return false;
      if (!isEntrySelection(selection)) return false;
      commit('start', selection);
      return true;
    },
    /** Validate before publishing; failed Shift/unknown requests preserve the exact view. */
    selectRelease: (request: unknown) => {
      if (store.getState().route !== 'start') return false;
      if (!request || typeof request !== 'object' || !('selection' in request) || !('shiftKey' in request))
        return false;
      const { selection, shiftKey } = request;
      if (!isEntrySelection(selection) || typeof shiftKey !== 'boolean') return false;
      if (Object.keys(request).some(key => key !== 'selection' && key !== 'shiftKey')) return false;
      if (requiresShiftRelease(selection) && !shiftKey) return false;
      commit('start', selection);
      return true;
    },
    /** Follow the current tutorial page's Next or Previous control. A page
     * without that control (Next on the last, Previous on the first) refuses. */
    turnInstructions: (action: 'next' | 'previous') => {
      const { route, selection, instructionsPage } = store.getState();
      if (route !== 'instructions') return false;
      if (!instructionPage(instructionsPage).controls.some(control => control.action === action)) return false;
      commit(route, selection, instructionsPage + (action === 'next' ? 1 : -1));
      return true;
    },
    preview: () => {
      if (store.getState().route !== 'start') return false;
      commit('preview', store.getState().selection);
      return true;
    },
    return: () => {
      if (store.getState().route === 'preview') {
        commit('start', 'neutral-entry');
        return;
      }
      if (store.getState().route === 'keys') {
        commit('options', 'neutral-entry');
        return;
      }
      commit('menu', 'neutral-entry');
    },
  });
}
