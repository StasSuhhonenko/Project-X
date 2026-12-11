/**
 * Reports whether the device's primary pointer is coarse (a finger rather than
 * a mouse or pen). Phones and tablets match; a desktop with a mouse does not,
 * even when it also has a touchscreen. The answer can change at run time, for
 * example when a tablet docks to a keyboard and trackpad.
 */
export interface CoarsePointerQuery {
  readonly matches: () => boolean;
  /** Calls `onChange` whenever the answer changes; returns the unsubscribe. */
  readonly subscribe: (onChange: () => void) => () => void;
}

const COARSE_POINTER_MEDIA = '(pointer: coarse)';

/** The part of `window` the query needs; tests pass a stand-in. */
export type MediaQuerySource = Readonly<{ matchMedia?: (query: string) => MediaQueryList }>;

export function createCoarsePointerQuery(source: MediaQuerySource | undefined = globalThis.window): CoarsePointerQuery {
  // Without matchMedia (server rendering, old engines) treat the device as
  // mouse-driven, so no touch overlay ever covers a desktop by mistake.
  const media = typeof source?.matchMedia === 'function' ? source.matchMedia(COARSE_POINTER_MEDIA) : null;
  return Object.freeze({
    matches: () => media?.matches ?? false,
    subscribe: (onChange: () => void) => {
      if (!media) return () => {};
      media.addEventListener('change', onChange);
      return () => media.removeEventListener('change', onChange);
    },
  });
}
