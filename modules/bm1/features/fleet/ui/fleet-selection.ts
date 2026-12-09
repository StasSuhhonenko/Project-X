/** UI-only selectedfleet[0..10]. Holes preserve authored icon positions; this
 * store never enters saves. Selection IDs come from live fleet projections. */
import { createStore } from 'zustand/vanilla';
import { devFreeze } from '@engine/simulation/dev-checks';

interface FleetSelection {
  readonly slots: readonly (string | null)[];
  readonly hoveredSlot: number | null;
}

const empty = () => Array.from({ length: 11 }, () => null);

export function createFleetSelection() {
  const store = createStore<FleetSelection>(() => devFreeze({ slots: devFreeze(empty()), hoveredSlot: null }));
  const commit = (slots: readonly (string | null)[], hoveredSlot = store.getState().hoveredSlot) =>
    store.setState(devFreeze({ slots: devFreeze(slots), hoveredSlot }), true);
  return devFreeze({
    getSnapshot: store.getState,
    subscribe: (listener: () => void) => store.subscribe(listener),
    clear: () => commit(empty(), null),
    replace: (ids: readonly string[]) => {
      const unique = [...new Set(ids)];
      commit(
        Array.from({ length: 11 }, (_, index) => unique[index] ?? null),
        null
      );
    },
    add: (id: string) => {
      const { slots } = store.getState();
      if (slots.includes(id)) return;
      const first = slots.indexOf(null);
      if (first < 0) return;
      commit(slots.map((slot, index) => (index === first ? id : slot)));
    },
    prune: (liveIds: readonly string[]) => {
      const { slots } = store.getState();
      if (slots.every(id => id === null || liveIds.includes(id))) return;
      commit(slots.map(id => (id !== null && liveIds.includes(id) ? id : null)));
    },
    hover: (slot: number | null) => {
      if (slot !== null && (!Number.isInteger(slot) || slot < 0 || slot > 8))
        throw new Error('Invalid fleet hover slot.');
      commit(store.getState().slots, slot);
    },
    select: (slot: number) => {
      // Nine hover receivers exist; only item1 and item2 release selects.
      if (slot !== 0 && slot !== 1) return null;
      const id = store.getState().slots[slot];
      commit(store.getState().slots.map((id, index) => (index === slot ? id : null)));
      return id ?? null;
    },
  });
}
