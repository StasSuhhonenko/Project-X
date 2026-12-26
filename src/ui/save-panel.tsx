/** Host-owned save operations with presentation placed by the active entry. */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ChangeEvent, type ReactNode } from 'react';
import type { AppStore } from '../app/app-store';
import { createSaveSession, type SaveSession } from '../app/save-session';
import type { GameModule } from '../content/game-module';
import { SINGLE_SAVE_SLOT_ID, type SaveSlotPolicy } from '../persistence/save-slot-policy';
import { createIndexedDbSaveSlots } from '../platform/browser/indexeddb-save-slot';
import { downloadGameJson } from '../platform/browser/save-file-transfer';
import type { SaveSlotsControls, SaveSlotView } from './save-slots-view';

function slotCaption(slot: SaveSlotView): string {
  if (slot.state === 'empty') return 'Empty';
  return slot.caption ?? 'Unreadable';
}

export interface SavePanel {
  /** Generic controls: Export and Import always; the slot list and manual save as policy allows. */
  readonly tools: ReactNode;
  /** A persistence warning the host shows on every screen, outside the tools,
   * so a failed autosave cannot go unnoticed during play. Null when none. */
  readonly notice: ReactNode;
  /** Slot listing and operations for a module screen to place. */
  readonly slots: SaveSlotsControls;
  /** The persistent session: start claims and arrival autosave go through its lock. */
  readonly session: SaveSession;
}

/**
 * Call once in the persistent application composition, then place the returned
 * controls in the active presentation. Busy/feedback and the operation lock
 * survive entry routes and scene remounts, including successful load/import.
 * Hiding the controls does not cancel an already requested validated operation.
 */
export function useSavePanel({
  store,
  gameModule,
  policy = null,
  canSave,
  isSaveBlocked,
  createStorage = createIndexedDbSaveSlots,
}: {
  readonly store: AppStore;
  readonly gameModule: GameModule;
  readonly policy?: SaveSlotPolicy | null;
  readonly canSave: boolean;
  /** Read live lifecycle state at capture, including artwork preflight. */
  readonly isSaveBlocked?: () => boolean;
  /** Replaceable for tests; browsers use IndexedDB. */
  readonly createStorage?: typeof createIndexedDbSaveSlots;
}): SavePanel {
  const blocked = useRef(isSaveBlocked);
  blocked.current = isSaveBlocked;
  const [session] = useState(() =>
    createSaveSession({
      store,
      gameModule,
      policy,
      storage: createStorage(gameModule.definition.id, policy?.slotIds ?? [SINGLE_SAVE_SLOT_ID]),
      isSaveBlocked: () => blocked.current?.() ?? false,
      download: json => downloadGameJson(json, gameModule),
    })
  );
  useEffect(() => {
    void session.refresh();
  }, [session]);
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  const fileInput = useRef<HTMLInputElement>(null);
  const slots = useMemo<SaveSlotsControls>(
    () => ({
      view: { ...state, canSave },
      // Session operations are stable, so screens can depend on them in effects.
      refresh: session.refresh,
      select: session.select,
      play: session.play,
      remove: session.remove,
      save: session.manualSaveAllowed ? session.save : undefined,
      abandonStart: session.abandonStart,
    }),
    [session, state, canSave]
  );

  const onImport = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.currentTarget.files?.[0];
    // Reset before awaiting so selecting the same repaired file fires again.
    event.currentTarget.value = '';
    if (!file) return;
    void session.importFile(file);
  };
  const { busy, feedback } = state;
  const singleSlot = session.policy === null;

  const tools = (
    <section className="save-panel" aria-label="Save and load">
      <h2>Save and load</h2>
      <p>
        {singleSlot
          ? 'One browser slot for this game. Export a JSON file to keep a separate copy.'
          : 'Browser save slots for this game. Export a JSON file to keep a separate copy.'}
      </p>
      {!singleSlot && session.manualSaveAllowed && (
        <ol className="save-slots" aria-label="Save slots">
          {(state.slots ?? []).map(slot => (
            <li key={slot.id} data-save-slot={slot.id}>
              <span>
                Slot {slot.number}: {slotCaption(slot)}
              </span>{' '}
              {canSave && (
                <button type="button" disabled={busy} onClick={() => void session.save(slot.id)}>
                  Save to slot {slot.number}
                </button>
              )}
              {slot.state !== 'empty' && (
                <button type="button" disabled={busy} onClick={() => void session.load(slot.id)}>
                  Load slot {slot.number}
                </button>
              )}
              {slot.state !== 'empty' && (
                <button type="button" disabled={busy} onClick={() => void session.remove(slot.id)}>
                  Delete slot {slot.number}
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
      <div className="save-actions">
        {singleSlot && canSave && (
          <button type="button" disabled={busy} onClick={() => void session.save(SINGLE_SAVE_SLOT_ID)}>
            Save in browser
          </button>
        )}
        {singleSlot && (
          <button type="button" disabled={busy} onClick={() => void session.load(SINGLE_SAVE_SLOT_ID)}>
            Load browser save
          </button>
        )}
        {canSave && (
          <button type="button" disabled={busy} onClick={() => void session.exportFile()}>
            Export file
          </button>
        )}
        <button type="button" disabled={busy} onClick={() => fileInput.current?.click()}>
          Import file
        </button>
        <input
          ref={fileInput}
          className="save-file-input"
          type="file"
          accept=".json,application/json"
          aria-label="Choose save file"
          onChange={onImport}
        />
      </div>
      {feedback && (
        <p className={`save-feedback ${feedback.kind}`} role={feedback.kind === 'error' ? 'alert' : 'status'}>
          {feedback.message}
        </p>
      )}
    </section>
  );
  const notice = state.warning ? (
    <p className="save-warning" role="alert">
      {state.warning}
    </p>
  ) : null;
  return { tools, notice, slots, session };
}
