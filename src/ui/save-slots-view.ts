/** Read-only save-slot projection and named operations offered to module screens. */

/** One slot as a screen shows it. `caption` is null unless the slot is `saved`. */
export interface SaveSlotView {
  readonly id: string;
  /** One-based position in the module's display order. */
  readonly number: number;
  /** `unreadable`: a record exists but fails storage, JSON or snapshot validation. */
  readonly state: 'empty' | 'saved' | 'unreadable';
  readonly caption: string | null;
}

export type SaveFeedback = { readonly kind: 'success' | 'error'; readonly message: string } | null;

export interface SaveSlotsView {
  /** Null until the first listing finishes, or when listing failed (see `feedback`). */
  readonly slots: readonly SaveSlotView[] | null;
  /** Only a non-empty slot can be selected. */
  readonly selectedSlotId: string | null;
  /** The slot the current or most recent game belongs to, if any. */
  readonly currentSlotId: string | null;
  /** True while one save operation holds the lock; other requests are ignored. */
  readonly busy: boolean;
  readonly feedback: SaveFeedback;
  /** A persistence problem the player must see during play, such as a failed
   * autosave or a game started without a slot. Cleared by the next successful
   * save, load, import or start. */
  readonly warning: string | null;
  /** The module's no-free-slot message after a refused new game, until cleared. */
  readonly startRefusal: string | null;
  readonly canSave: boolean;
}

/**
 * Operations validate their own preconditions when called, so a control
 * rendered from an earlier view cannot bypass the lock or a blocked save.
 */
export interface SaveSlotsControls {
  readonly view: SaveSlotsView;
  /** Re-read every slot from storage. */
  readonly refresh: () => void;
  /** Select a non-empty slot; empty or unknown slots change nothing. */
  readonly select: (slotId: string) => void;
  /** Validate and start the selected slot's game; a failure changes nothing. */
  readonly play: () => void;
  readonly remove: (slotId: string) => void;
  /** Present only when the module allows manual saves. */
  readonly save?: ((slotId: string) => void) | undefined;
  /** Call when leaving the screen that asked for a new game: clears its refusal
   * and abandons a slot claim still in progress. */
  readonly abandonStart: () => void;
}
