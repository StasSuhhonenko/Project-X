/** Local contact attachment/growth only. A different selected identity removes
 * the old communication clip; closing never clears authoritative selection. */
import { createStore } from 'zustand/vanilla';
import { devFreeze } from '@engine/simulation/dev-checks';
import { stepToward } from '../../../shell/frame-step';
import { CONTACT_LAYOUT as layout } from './contact-layout';

type ContactRoute = 'planet' | 'selected';
export type PurchaseHint = 'none' | 'offer' | 'demand' | 'busy';
/** How a hailed ship answers. It is fixed when the hail opens, as the source
 * panel's text is: `jammed` for a ship on alert, `apology` when that ship is
 * also targeting the player (Page-1-25841.as:1006–1011). */
export type ContactHostility = 'none' | 'jammed' | 'apology';
const hostilities: readonly ContactHostility[] = ['none', 'jammed', 'apology'];
/** What a ship that may be apologized to last said: nothing yet, its
 * Apologize rollover line, or its answer to the apology. */
export type HostileReply = 'none' | 'rollover' | 'accepted' | 'refused';
const replies: readonly HostileReply[] = ['none', 'rollover', 'accepted', 'refused'];

type ContactView = {
  readonly scale: number;
  readonly purchaseHint: PurchaseHint;
  readonly hostility: ContactHostility;
  readonly reply: HostileReply;
  /** Counts opens so growth restarts when the same contact is hailed again. */
  readonly revision: number;
} & ({ readonly route: null; readonly id: null } | { readonly route: ContactRoute; readonly id: string });

/** Creates an isolated transient store with frozen snapshots and validated named
 * operations. References identify presentation inputs, never authoritative world
 * selection. Growth uses percentage points; invalid open input publishes nothing. */
export function createContactController() {
  const store = createStore<ContactView>(() =>
    devFreeze({
      route: null,
      id: null,
      scale: layout.initialScale,
      purchaseHint: 'none',
      hostility: 'none',
      reply: 'none',
      revision: 0,
    })
  );
  const commit = (state: ContactView) => store.setState(devFreeze(state), true);
  const close = () =>
    commit({
      ...store.getState(),
      route: null,
      id: null,
      scale: layout.initialScale,
      purchaseHint: 'none',
      hostility: 'none',
      reply: 'none',
    });
  return Object.freeze({
    getSnapshot: store.getState,
    subscribe: (listener: () => void) => store.subscribe(listener),
    open: (route: ContactRoute, id: string, hostility: ContactHostility = 'none') => {
      if (route !== 'planet' && route !== 'selected') throw new Error('Invalid contact route.');
      if (typeof id !== 'string' || id.length === 0) throw new Error('Contact ID must be nonempty.');
      if (!hostilities.includes(hostility)) throw new Error('Invalid contact hostility.');
      if (route === 'planet' && hostility !== 'none') throw new Error('A planet hail cannot be hostile.');
      commit({
        route,
        id,
        scale: layout.initialScale,
        purchaseHint: 'none',
        hostility,
        reply: 'none',
        revision: store.getState().revision + 1,
      });
    },
    close,
    purchaseHint: (hint: PurchaseHint) => {
      const current = store.getState();
      if (current.route !== 'selected' || current.purchaseHint === hint) return;
      commit({ ...current, purchaseHint: hint });
    },
    /** The ship's line stays until it says something else or the panel closes,
     * like the source `shiptext` field. Only an apology hail accepts it. */
    reply: (reply: HostileReply) => {
      if (!replies.includes(reply)) throw new Error('Invalid hostile reply.');
      const current = store.getState();
      if (current.hostility !== 'apology' || current.reply === reply) return;
      commit({ ...current, reply });
    },
    reconcile: (planetId: string | null, selectedId: string | null) => {
      const view = store.getState();
      if (view.route === 'planet' && view.id !== planetId) close();
      if (view.route === 'selected' && view.id !== selectedId) close();
    },
    advance: () => {
      const view = store.getState();
      if (!view.route || view.scale === layout.maximumScale) return;
      commit({ ...view, scale: stepToward(view.scale, layout.maximumScale, layout.growthPerFrame) });
    },
  });
}
