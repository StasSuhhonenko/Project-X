/** Host save session: the slot the current game belongs to, the slot listing,
 * and every save operation behind one lock with one feedback line.
 *
 * Which slot a game belongs to is host session state. It never enters the
 * world or the save snapshot, so the save format does not depend on it.
 * Without a module policy the host keeps one browser slot and the original
 * single-slot controls. */
import { ZodError } from 'zod';
import { createStore } from 'zustand/vanilla';
import type { GameModule } from '../content/game-module';
import { boundSaveSlotCaption, SINGLE_SAVE_SLOT_ID, type SaveSlotPolicy } from '../persistence/save-slot-policy';
import { parseSaveSnapshot } from '../persistence/save-snapshot';
import {
  loadCurrentGame,
  parseStoredJson,
  saveCurrentGame,
  type SaveSlotStorage,
  type StoredSaveSlot,
} from '../platform/browser/indexeddb-save-slot';
import { exportCurrentGameJson, parseGameJson, readGameFile } from '../platform/browser/save-file-transfer';
import { devFreeze } from '../simulation/dev-checks';
import type { SaveSlotsView, SaveSlotView } from '../ui/save-slots-view';
import type { AppStore } from './app-store';

export type SaveSessionView = Omit<SaveSlotsView, 'canSave'>;

export const SAVE_BLOCKED_MESSAGE = 'Wait for travel or vessel preparation to finish before saving.';

export function saveErrorMessage(error: unknown): string {
  if (error instanceof ZodError) {
    const issue = error.issues[0];
    const location = issue?.path.join('.') || 'save data';
    return `Invalid save at ${location}: ${issue?.message ?? 'validation failed'}.`;
  }
  return error instanceof Error ? error.message : String(error);
}

export interface SaveSessionOptions {
  readonly store: AppStore;
  readonly gameModule: GameModule;
  readonly storage: SaveSlotStorage;
  /** Null keeps the single browser slot. */
  readonly policy: SaveSlotPolicy | null;
  /** Read live lifecycle state at capture, including artwork preflight. */
  readonly isSaveBlocked: () => boolean;
  /** Hand exported JSON to the browser; the browser owns the file location. */
  readonly download: (json: string) => void;
}

export function createSaveSession({ store, gameModule, storage, policy, isSaveBlocked, download }: SaveSessionOptions) {
  const slotIds = policy?.slotIds ?? [SINGLE_SAVE_SLOT_ID];
  const caption = policy?.caption ?? (() => 'Browser save');
  const view = createStore<SaveSessionView>(() =>
    devFreeze({
      slots: null,
      selectedSlotId: null,
      currentSlotId: policy ? null : SINGLE_SAVE_SLOT_ID,
      busy: false,
      feedback: null,
      warning: null,
      startRefusal: null,
    })
  );
  const publish = (patch: Partial<SaveSessionView>) => view.setState(devFreeze({ ...view.getState(), ...patch }), true);
  const slotNumber = (id: string) => slotIds.indexOf(id) + 1;

  /** A stored record is `saved` only when it passes the same validation as a load. */
  const project = (entry: StoredSaveSlot, index: number): SaveSlotView => {
    const base = { id: entry.id, number: index + 1 };
    if (entry.kind === 'empty') return devFreeze({ ...base, state: 'empty', caption: null });
    if (entry.kind === 'unreadable') return devFreeze({ ...base, state: 'unreadable', caption: null });
    try {
      const snapshot = parseSaveSnapshot(parseStoredJson(entry.json), gameModule);
      return devFreeze({
        ...base,
        state: 'saved',
        caption: boundSaveSlotCaption(caption(snapshot, gameModule.definition)),
      });
    } catch {
      return devFreeze({ ...base, state: 'unreadable', caption: null });
    }
  };
  /** Publish a fresh listing and drop a selection whose slot became empty. */
  const list = async (): Promise<readonly SaveSlotView[]> => {
    const slots = devFreeze((await storage.list()).map(project));
    const { selectedSlotId } = view.getState();
    const keepSelection = slots.some(slot => slot.id === selectedSlotId && slot.state !== 'empty');
    publish({ slots, selectedSlotId: keepSelection ? selectedSlotId : null });
    return slots;
  };
  /** After a completed change the listing is a convenience; its failure must
   * not turn a successful write into a reported failure. Returns false when the
   * listing could not be refreshed, so the caller can say so. */
  const relist = async (): Promise<boolean> => {
    try {
      await list();
      return true;
    } catch {
      publish({ slots: null, selectedSlotId: null });
      return false;
    }
  };
  const RELIST_FAILED = ' The slot list could not be refreshed.';

  // One lock for every operation. Player requests made while it is held are
  // ignored, so screens disable their controls while `busy`; queued requests
  // (autosave and listing) wait their turn instead of being lost.
  let pending = 0;
  // Leaving the screen that asked for a new game abandons a claim still in
  // progress; the claim then ends without starting anything.
  let startRequest = 0;
  let tail: Promise<void> = Promise.resolve();
  const run = (
    action: () => Promise<string | null> | string | null,
    options: { readonly queued?: boolean; readonly keepFeedback?: boolean } = {}
  ): Promise<void> => {
    if (pending > 0 && !options.queued) return Promise.resolve();
    pending += 1;
    publish({ busy: true });
    tail = tail
      .then(async () => {
        if (!options.keepFeedback) publish({ feedback: null });
        try {
          const message = await action();
          if (message) publish({ feedback: { kind: 'success', message } });
        } catch (error) {
          publish({ feedback: { kind: 'error', message: saveErrorMessage(error) } });
        }
      })
      .finally(() => {
        pending -= 1;
        if (pending === 0) publish({ busy: false });
      });
    return tail;
  };

  /** Read one slot and publish its game; validation failures change nothing. */
  const load = async (slotId: string): Promise<string> => {
    const loaded = await loadCurrentGame(store, storage, slotId);
    if (!loaded) return policy ? 'That save slot is empty.' : 'No browser save found for this game.';
    publish({ currentSlotId: slotId, warning: null });
    return policy ? `Loaded saved game ${slotNumber(slotId)}.` : 'Loaded browser save.';
  };
  /** The first slot with no record, read fresh from storage. */
  const firstEmptySlot = async (): Promise<string | null> =>
    (await list()).find(slot => slot.state === 'empty')?.id ?? null;
  const manualSaveAllowed = !policy || policy.manualSave;

  return Object.freeze({
    getSnapshot: view.getState,
    subscribe: (listener: () => void) => view.subscribe(listener),
    policy,
    manualSaveAllowed,
    refresh: () =>
      run(
        async () => {
          await list();
          return null;
        },
        { queued: true, keepFeedback: true }
      ),
    select: (slotId: string) => {
      const slot = view.getState().slots?.find(candidate => candidate.id === slotId);
      // Selecting an empty slot is silent in the original and changes nothing.
      if (!slot || slot.state === 'empty') return;
      publish({ selectedSlotId: slotId });
    },
    /** Load one slot directly; used by the single-slot controls. */
    load: (slotId: string) => run(() => load(slotId)),
    /** Load the selected slot. Only a currently listed, occupied slot can be played. */
    play: () =>
      run(() => {
        const { selectedSlotId, slots } = view.getState();
        const listed = slots?.some(slot => slot.id === selectedSlotId && slot.state !== 'empty');
        if (!selectedSlotId || !listed) throw new Error('Select a saved game first.');
        return load(selectedSlotId);
      }),
    remove: (slotId: string) =>
      run(async () => {
        const slot = view.getState().slots?.find(candidate => candidate.id === slotId);
        if (!slot || slot.state === 'empty') return null;
        await storage.remove(slotId);
        // The current game keeps its slot; its next save writes there again.
        const { selectedSlotId } = view.getState();
        publish({ startRefusal: null, selectedSlotId: selectedSlotId === slotId ? null : selectedSlotId });
        const listed = await relist();
        return `Deleted saved game ${slot.number}.${listed ? '' : RELIST_FAILED}`;
      }),
    save: (slotId: string) =>
      run(async () => {
        if (!manualSaveAllowed) throw new Error('This game saves automatically.');
        if (isSaveBlocked()) throw new Error(SAVE_BLOCKED_MESSAGE);
        await saveCurrentGame(store, storage, slotId);
        publish({ currentSlotId: slotId, warning: null });
        const listed = await relist();
        const message = policy ? `Saved to slot ${slotNumber(slotId)}.` : 'Saved to this browser.';
        return `${message}${listed ? '' : RELIST_FAILED}`;
      }),
    /** Write the current game into its slot once an arrival is committed.
     * The snapshot is captured now, while the arrived world is current, and
     * only the write waits behind a running operation; later play cannot
     * change what is saved. Skipped when the game has no slot or travel or
     * vessel preparation blocks saving. A failure raises the persistent
     * warning; the game continues and the slot keeps its earlier record. */
    autosave: () => {
      if (policy?.autosave !== 'arrival') return Promise.resolve();
      const slotId = view.getState().currentSlotId;
      if (slotId === null || store.getState().world?.status !== 'active' || isSaveBlocked()) return Promise.resolve();
      const failed = (error: unknown) =>
        publish({
          warning: `Autosave failed: ${saveErrorMessage(error)} The game continues; the slot keeps its earlier save.`,
        });
      let json: string;
      try {
        json = JSON.stringify(store.getState().captureSaveSnapshot());
      } catch (error) {
        failed(error);
        return Promise.resolve();
      }
      return run(
        async () => {
          try {
            await storage.write(slotId, json);
          } catch (error) {
            failed(error);
            return null;
          }
          publish({ warning: null });
          await relist();
          return null;
        },
        { queued: true, keepFeedback: true }
      );
    },
    exportFile: () =>
      run(() => {
        if (isSaveBlocked()) throw new Error(SAVE_BLOCKED_MESSAGE);
        download(exportCurrentGameJson(store));
        return 'Save file download started.';
      }),
    /** Validate the whole file before claiming a slot, so a bad file is
     * reported as such even when every slot is occupied. */
    importFile: (file: File) =>
      run(async () => {
        const input = parseGameJson(await readGameFile(file));
        parseSaveSnapshot(input, gameModule);
        const slotId = policy?.claimOnImport ? await firstEmptySlot() : policy ? null : SINGLE_SAVE_SLOT_ID;
        if (policy?.claimOnImport && slotId === null) throw new Error(policy.noFreeSlotMessage);
        store.getState().restoreSaveSnapshot(input);
        publish({ currentSlotId: slotId, warning: null });
        return `Imported ${file.name}.`;
      }),
    /**
     * Start a new game through `start`, which returns false when its menu or
     * terminal session is no longer current. With a claiming policy the first
     * empty slot becomes the game's slot (nothing is written yet); with every
     * slot full the start is refused with the module's message, both as
     * `startRefusal` for the entry and as feedback for other screens. Storage
     * that cannot be listed does not prevent play: the game starts without a
     * slot and the persistent warning says it will not be saved. A claim
     * waits behind a running operation (such as a listing); a start that needs
     * no claim is ignored while the lock is held, like other player requests,
     * so a pending load or import cannot replace the game it would start.
     */
    startNewGame: (start: () => boolean): Promise<void> => {
      if (!policy?.claimOnStart) {
        if (pending > 0) return Promise.resolve();
        if (start()) publish({ currentSlotId: policy ? null : SINGLE_SAVE_SLOT_ID, startRefusal: null, warning: null });
        return Promise.resolve();
      }
      const request = ++startRequest;
      return run(
        async () => {
          publish({ startRefusal: null });
          let slotId: string | null;
          try {
            slotId = await firstEmptySlot();
          } catch (error) {
            if (request !== startRequest || !start()) return null;
            publish({
              currentSlotId: null,
              warning: `Saved games are unavailable, so this game will not be saved: ${saveErrorMessage(error)}`,
            });
            return null;
          }
          if (request !== startRequest) return null;
          if (slotId === null) {
            publish({
              startRefusal: policy.noFreeSlotMessage,
              feedback: { kind: 'error', message: policy.noFreeSlotMessage },
            });
            return null;
          }
          if (start()) publish({ currentSlotId: slotId, warning: null });
          return null;
        },
        { queued: true }
      );
    },
    /** The screen that asked for a new game was left: clear its refusal and
     * abandon a claim still in progress. */
    abandonStart: () => {
      startRequest += 1;
      if (view.getState().startRefusal !== null) publish({ startRefusal: null });
    },
  });
}

export type SaveSession = ReturnType<typeof createSaveSession>;
