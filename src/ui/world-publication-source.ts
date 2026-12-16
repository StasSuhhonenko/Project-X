/** Read-only synchronous publications, independent of React rendering cadence. */
import { devFreeze } from '../simulation/dev-checks';
import type { WorldState } from '../simulation/model/world-state';

export interface WorldPublication {
  readonly world: WorldState | null;
  readonly sessionRevision: number;
}

export interface WorldPublicationSource {
  getSnapshot(): WorldPublication;
  subscribe(listener: (publication: WorldPublication) => void): () => void;
}

/** Shares the world's existing immutable view, without commands or store access.
 * Subscribers must seed a baseline on attachment and session changes: a saved
 * history record describes the past, never a request to repeat an effect. */
export function createWorldPublicationSource(source: {
  getState(): WorldPublication;
  subscribe(listener: (state: WorldPublication) => void): () => void;
}): WorldPublicationSource {
  const project = ({ world, sessionRevision }: WorldPublication): WorldPublication =>
    devFreeze({ world, sessionRevision });
  return Object.freeze({
    getSnapshot: () => project(source.getState()),
    subscribe: (receive: (publication: WorldPublication) => void) =>
      source.subscribe(state => receive(project(state))),
  });
}
