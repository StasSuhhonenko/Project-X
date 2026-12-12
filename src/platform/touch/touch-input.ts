/**
 * Tracks which on-screen controls each finger holds and guarantees every press
 * is matched by exactly one release.
 *
 * Several fingers may hold the same control (two thumbs on one fire button);
 * the control is pressed when the first finger arrives and released when the
 * last one leaves. Each hold carries its own release callback, captured at
 * press time, so a control that disappears from the layout while held is still
 * released through the callback that pressed it.
 *
 * Holds also end when the window loses focus or the page is hidden, because the
 * browser stops delivering the finger's lift in those cases and the control
 * would otherwise stay held.
 */
export interface TouchHold {
  /** Identifies the control across fingers and layout changes. */
  readonly key: string;
  readonly press: () => void;
  readonly release: () => void;
}

export interface TouchInput {
  /**
   * Replace what one finger holds. Controls it no longer holds release (unless
   * another finger still holds them); newly held controls press.
   */
  readonly hold: (pointerId: number, holds: readonly TouchHold[]) => void;
  /**
   * Like `hold`, but only for a finger that is still holding: one whose press
   * has not ended or been released by focus loss or a hidden page. A slide
   * reported after such a release must not press anything without a new touch.
   */
  readonly move: (pointerId: number, holds: readonly TouchHold[]) => void;
  readonly releasePointer: (pointerId: number) => void;
  /** Release every held control whose key is not in `keys`. */
  readonly retainKeys: (keys: ReadonlySet<string>) => void;
  readonly releaseAll: () => void;
  /** Release everything and remove the window and document listeners. */
  readonly dispose: () => void;
}

/** The listener surface used for focus loss; `window` in the browser. */
type ListenerTarget = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
/** The listener surface used for page visibility; `document` in the browser. */
type VisibilityTarget = ListenerTarget & Readonly<{ visibilityState: DocumentVisibilityState }>;

export interface TouchInputOptions {
  /** Receives the set of held keys after every change, for pressed styling. */
  readonly onHeldChange?: (keys: ReadonlySet<string>) => void;
  readonly windowTarget?: ListenerTarget;
  readonly documentTarget?: VisibilityTarget;
}

type HeldControl = { readonly release: () => void; readonly pointers: Set<number> };

export function createTouchInput({
  onHeldChange,
  windowTarget = globalThis.window,
  documentTarget = globalThis.document,
}: TouchInputOptions = {}): TouchInput {
  const held = new Map<string, HeldControl>();
  const pointerKeys = new Map<number, ReadonlySet<string>>();
  let disposed = false;

  const notify = (): void => onHeldChange?.(new Set(held.keys()));
  /** Drop one finger from a control; release it when no finger remains. */
  const leave = (key: string, pointerId: number): boolean => {
    const control = held.get(key);
    if (!control) return false;
    control.pointers.delete(pointerId);
    if (control.pointers.size > 0) return false;
    held.delete(key);
    control.release();
    return true;
  };
  const releasePointer = (pointerId: number): void => {
    const keys = pointerKeys.get(pointerId);
    if (!keys) return;
    pointerKeys.delete(pointerId);
    const released = [...keys].map(key => leave(key, pointerId));
    if (released.some(Boolean)) notify();
  };
  const hold = (pointerId: number, holds: readonly TouchHold[]): void => {
    if (disposed) return;
    const nextKeys = new Set(holds.map(entry => entry.key));
    const previousKeys = pointerKeys.get(pointerId) ?? new Set<string>();
    pointerKeys.set(pointerId, nextKeys);
    const released = [...previousKeys].filter(key => !nextKeys.has(key)).map(key => leave(key, pointerId));
    const pressed = holds
      .filter(entry => !previousKeys.has(entry.key))
      .map(entry => {
        const existing = held.get(entry.key);
        if (existing) {
          existing.pointers.add(pointerId);
          return false;
        }
        held.set(entry.key, { release: entry.release, pointers: new Set([pointerId]) });
        entry.press();
        return true;
      });
    if (released.some(Boolean) || pressed.some(Boolean)) notify();
  };
  const move = (pointerId: number, holds: readonly TouchHold[]): void => {
    if (!pointerKeys.has(pointerId)) return;
    hold(pointerId, holds);
  };
  const retainKeys = (keys: ReadonlySet<string>): void => {
    const dropped = [...held.keys()].filter(key => !keys.has(key));
    if (dropped.length === 0) return;
    pointerKeys.forEach((pointerKeySet, pointerId) =>
      pointerKeys.set(pointerId, new Set([...pointerKeySet].filter(key => keys.has(key))))
    );
    dropped.forEach(key => {
      const control = held.get(key);
      held.delete(key);
      control?.release();
    });
    notify();
  };
  const releaseAll = (): void => {
    pointerKeys.clear();
    if (held.size === 0) return;
    const controls = [...held.values()];
    held.clear();
    controls.forEach(control => control.release());
    notify();
  };
  const handleVisibility = (): void => {
    if (documentTarget?.visibilityState === 'hidden') releaseAll();
  };
  windowTarget?.addEventListener('blur', releaseAll);
  documentTarget?.addEventListener('visibilitychange', handleVisibility);

  return Object.freeze({
    hold,
    move,
    releasePointer,
    retainKeys,
    releaseAll,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      windowTarget?.removeEventListener('blur', releaseAll);
      documentTarget?.removeEventListener('visibilitychange', handleVisibility);
      releaseAll();
    },
  });
}
