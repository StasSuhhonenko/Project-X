import { useState, useSyncExternalStore } from 'react';
import { createCoarsePointerQuery } from '../../platform/touch/coarse-pointer';

/** True on touch-first devices; re-renders when the primary pointer changes. */
export function useCoarsePointer(): boolean {
  const [query] = useState(createCoarsePointerQuery);
  // The server snapshot is false: no overlay is drawn before the browser answers.
  return useSyncExternalStore(query.subscribe, query.matches, () => false);
}
