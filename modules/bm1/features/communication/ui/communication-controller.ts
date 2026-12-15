/** Per-mounted-scene observation of the latest authoritative report. It owns no
 * simulation acknowledgment: close changes only this transient attachment. */
import { createStore } from 'zustand/vanilla';
import { devFreeze } from '@engine/simulation/dev-checks';
import { NoticeMessageSchema, type PlayerFeedbackComponent } from '@engine/simulation/model/entity-components';
import { stepToward } from '../../../shell/frame-step';
import { CONTACT_LAYOUT as layout } from '../../contact/ui/contact-layout';

type CommunicationOutcome = NonNullable<PlayerFeedbackComponent['communication']>;

interface CommunicationView {
  readonly observed: number;
  readonly pending: CommunicationOutcome | null;
  readonly report: CommunicationOutcome | null;
  readonly scale: number;
}

/** Seed from the mounted world, including restore/travel/remount, so historical
 * outcomes never replay. New reports stay pending through decode failure/retry;
 * only successful attachment advances the observed sequence. Identical messages
 * with a new sequence can reopen or replace the report. */
export function createCommunicationController(initial: CommunicationOutcome | null) {
  const baseline = initial?.sequence ?? 0;
  const store = createStore<CommunicationView>(() =>
    devFreeze({
      observed: baseline,
      pending: null,
      report: null,
      scale: layout.initialScale,
    })
  );
  const commit = (next: CommunicationView) => store.setState(devFreeze(next), true);
  return Object.freeze({
    getSnapshot: store.getState,
    subscribe: (listener: () => void) => store.subscribe(listener),
    /** Transient type-13 scan uses the existing event receiver without advancing
     * the authoritative observation baseline or writing simulation state. */
    showScan: (message: string) => {
      const current = store.getState();
      commit({
        ...current,
        pending: null,
        report: devFreeze({
          sequence: current.observed + 1,
          code: 'planet-scan',
          message: message === '' ? '' : NoticeMessageSchema.parse(message),
        }),
        scale: layout.initialScale,
      });
    },
    observe: (outcome: CommunicationOutcome | null, available: boolean) => {
      const current = store.getState();
      const pending = outcome && outcome.sequence > current.observed ? outcome : current.pending;
      if (!pending) return;
      if (available) {
        commit({ observed: pending.sequence, pending: null, report: pending, scale: layout.initialScale });
        return;
      }
      if (current.pending?.sequence === pending.sequence) return;
      commit({ ...current, pending, report: null, scale: layout.initialScale });
    },
    close: () => {
      const current = store.getState();
      if (!current.report) return;
      commit({ ...current, report: null, scale: layout.initialScale });
    },
    advance: () => {
      const current = store.getState();
      if (!current.report || current.scale === layout.maximumScale) return;
      commit({ ...current, scale: stepToward(current.scale, layout.maximumScale, layout.growthPerFrame) });
    },
  });
}
export type CommunicationController = ReturnType<typeof createCommunicationController>;
