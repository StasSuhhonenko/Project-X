/** Host lifecycle for the selected spatial adapter; rejects late completions. */
import { useEffect, useRef } from 'react';
import type { ScenePreparation } from '../app/scene-preparation';
import type { GameModuleDefinition } from '../content/schemas/game-module';
import type { PublishPresentedFrame } from '../rendering/contracts/presented-frame';
import type { SpatialActivation, SpatialStateSource, SpatialView } from '../rendering/contracts/spatial-presentation';
import { selectPlayerEntity } from '../simulation/model/world-state';

export function GameViewport({
  store,
  definition,
  onViewReady,
  onViewError,
  scenes,
  onSelectTarget,
  onActivate,
  publishPresentedFrame,
  onReleaseLocalObject,
  onReleaseAsteroid,
  onHint,
}: {
  readonly store: SpatialStateSource;
  readonly definition: GameModuleDefinition;
  readonly onViewReady: (view: SpatialView | null) => void;
  readonly onViewError?: (error: Error) => void;
  readonly scenes: ScenePreparation;
  readonly onSelectTarget: (id: string | null) => void;
  readonly onActivate: (contact: SpatialActivation | null) => void;
  readonly onReleaseLocalObject?: ((id: string) => void) | undefined;
  readonly onReleaseAsteroid?: ((id: string) => void) | undefined;
  readonly onHint?: ((text: string) => void) | undefined;
  readonly publishPresentedFrame?: PublishPresentedFrame;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = hostRef.current;
    const initial = store.getState();
    if (!host || !initial.world) return;
    let disposed = false;
    let lease: Awaited<ReturnType<ScenePreparation['acquire']>> | undefined;
    let view: SpatialView | undefined;
    const current = () => {
      const state = store.getState();
      if (disposed || !lease?.isCurrent() || !state.world || state.sessionRevision !== initial.sessionRevision)
        return false;
      const first = selectPlayerEntity(initial.world!);
      const active = selectPlayerEntity(state.world);
      return first.definitionId === active.definitionId && first.location.systemId === active.location.systemId;
    };
    const pending = scenes.acquire(initial.world);
    const generation = scenes.getGeneration();
    void pending
      .then(async acquired => {
        lease = acquired;
        if (!current()) {
          acquired.release();
          return;
        }
        // The lease stays alive until attach has settled, even after unmount.
        view = await acquired.owner.attach({
          host,
          source: store,
          // The snapshot mirrors whatever this view last drew, so it is gated
          // only by this attachment's lifetime, not by lease currency: a
          // vessel preflight retires the lease while this view keeps drawing,
          // and a failed preflight leaves it mounted. A successor attachment
          // only starts after this cleanup has set `disposed`, and a disposed
          // view stops painting, so a retired writer cannot overwrite it.
          publishPresentedFrame:
            publishPresentedFrame &&
            (frame => {
              if (!disposed) publishPresentedFrame(frame);
            }),
          intents: {
            releaseAsteroid: id => {
              if (current()) onReleaseAsteroid?.(id);
            },
            releaseLocalObject: id => {
              if (current()) onReleaseLocalObject?.(id);
            },
            hint: text => {
              if (current()) onHint?.(text);
            },
            selectTarget: id => {
              if (current()) onSelectTarget(id);
            },
            activate: contact => {
              if (current()) onActivate(contact);
            },
          },
        });
        if (!current()) {
          try {
            view.dispose();
          } finally {
            acquired.release();
          }
          return;
        }
        onViewReady(view);
      })
      .catch(error => {
        lease?.release();
        if (disposed || scenes.getGeneration() !== generation) return;
        const failure = error instanceof Error ? error : new Error(String(error));
        onViewError?.(failure);
        host.textContent = `The spatial view could not start: ${failure.message}`;
        host.setAttribute('role', 'alert');
      });
    return () => {
      disposed = true;
      publishPresentedFrame?.(null);
      onViewReady(null);
      if (view) {
        try {
          view.dispose();
        } finally {
          lease?.release();
        }
      }
    };
  }, [
    store,
    scenes,
    onViewReady,
    onViewError,
    onSelectTarget,
    onActivate,
    publishPresentedFrame,
    onReleaseLocalObject,
    onReleaseAsteroid,
    onHint,
  ]);

  return (
    <div
      className="game-viewport"
      style={{ aspectRatio: `${definition.viewport.width} / ${definition.viewport.height}` }}
      ref={hostRef}
      aria-label={`${definition.title} game view`}
    />
  );
}
