/** Scene-owned travel transaction: preflight -> arrival readiness -> summary.
 * Only the store commits fuel/date/world state. This owner holds the exact
 * arrival for rollback and disposes its wait/audio when the scene is replaced.
 *
 * Simulation ownership by phase (see `pausesWorld`/`isDeparting`):
 * - `preparing` (the departure artwork and destination preload): the local
 *   world keeps advancing with idle player controls, as in the source, where
 *   `mapclick` commits at once and every NPC clip keeps running while the
 *   player clip plays its warp. The source world is therefore not retained;
 *   the commit revalidates the then-current world of the same session.
 * - `arriving` and the retained arrival summary: fixed updates pause until the
 *   destination view is ready and the player acknowledges the report.
 */
import { createStore } from 'zustand/vanilla';
import type { GameModule } from '../content/game-module';
import type { RouteErrorKind, RoutePhase } from '../features/travel/route-view';
import {
  acceptedLocalAperture,
  prepareLocalRoute,
  travelToSelectedDestination,
  type AcceptedLocalRoute,
} from '../features/travel/travel';
import { createTravelPresentation, type TravelPresentationView } from '../features/travel/travel-presentation-view';
import type { LocalRouteIntent } from '../features/travel/travel-request';
import { devFreeze } from '../simulation/dev-checks';
import { selectPlayerEntity, type WorldState } from '../simulation/model/world-state';
import type { TravelPresentationOptions } from '../ui/module-client';
import { SILENT_CUE, type AudioCue } from '../ui/sound-player';
import type { AppStore } from './app-store';
import { createDepartureHold } from './departure-hold';
import type { ScenePreparation } from './scene-preparation';

interface TravelLifecycleView {
  readonly phase: RoutePhase;
  readonly travel: TravelPresentationView | null;
  readonly error: string | null;
  readonly errorKind: RouteErrorKind | null;
  readonly errorRevision: number;
}

/** Operation handles are private service state, never serializable game data.
 * A preparing operation records only its session and origin system: the world
 * object itself is replaced every tick while the departure plays. */
type Operation =
  | {
      readonly kind: 'preparing';
      readonly sessionRevision: number;
      readonly originSystemId: number;
      readonly destinationSystemId: number;
      readonly localIntent: LocalRouteIntent | undefined;
      readonly acceptedLocalRoute: AcceptedLocalRoute | undefined;
      readonly hold: ReturnType<typeof createDepartureHold>;
    }
  | { readonly kind: 'arriving'; readonly arrival: WorldState };

export function createTravelLifecycle(
  store: AppStore,
  gameModule: GameModule,
  options: TravelPresentationOptions,
  resetInput: () => void,
  scenes: Pick<ScenePreparation, 'prepare' | 'projectPlayer' | 'cancelTravel' | 'confirmVisit'>,
  audio: AudioCue = SILENT_CUE,
  /** Called once per committed arrival, as its report appears. The world is
   * final and paused, no operation is pending, and a save captures the world
   * only, so the host may autosave here. The original saved at this moment. */
  onArrivalSettled: () => void = () => {}
) {
  const view = createStore<TravelLifecycleView>(() =>
    devFreeze({
      phase: 'ready',
      travel: null,
      error: null,
      errorKind: null,
      errorRevision: 0,
    })
  );
  let operation: Operation | null = null;
  let revision = 0;
  let active = true;

  const publish = (patch: Partial<TravelLifecycleView>) => {
    const next = { ...view.getState(), ...patch };
    // Each publication gets a new journey handle so a callback from before
    // viewport readiness cannot dismiss the ready report.
    const travel = next.travel === null ? null : devFreeze({ ...next.travel });
    view.setState(devFreeze({ ...next, travel }), true);
    resetInput();
  };
  const reportError = (message: string, kind: RouteErrorKind = 'departure') => {
    publish({ error: message, errorKind: kind, errorRevision: view.getState().errorRevision + 1 });
  };
  const isBusy = () => operation !== null || view.getState().travel !== null;
  const cancelOperation = () => {
    revision += 1;
    const cancelled = operation;
    operation = null;
    try {
      if (cancelled?.kind === 'preparing') cancelled.hold.cancel();
      if (cancelled?.kind === 'arriving') store.getState().rollbackFailedTravel(cancelled.arrival);
    } finally {
      // Release the store lock before adapter cleanup, which can itself fail.
      audio.stop();
      if (cancelled) scenes.cancelTravel();
    }
  };

  const depart = (localIntent?: LocalRouteIntent) => {
    if (!active || isBusy()) return;
    const source = store.getState().world;
    if (!source || source.status !== 'active') return;
    if (localIntent && localIntent.sessionRevision !== store.getState().sessionRevision) return;
    const player = selectPlayerEntity(source);
    const vessel = gameModule.catalog.getShipDefinition(player.definitionId);
    const request = ++revision;
    try {
      if (!vessel) throw new Error('Active travel vessel definition is unavailable.');
      const environment = {
        content: gameModule.definition.content,
        governments: gameModule.definition.governments,
        systems: gameModule.definition.systems,
        progression: gameModule.definition.progression,
        vessel,
        rules: gameModule.rules,
        lifecycle: gameModule.definition.lifecycle,
        resourceIds: gameModule.definition.resources.map(resource => resource.id),
        daysPerMajor: gameModule.definition.calendar.daysPerMajor,
      };
      const prepared = localIntent ? prepareLocalRoute(source, environment, localIntent) : null;
      if (prepared && prepared.kind !== 'accepted') {
        if (prepared.kind === 'refused') store.getState().travelToSelectedDestination(localIntent);
        return;
      }
      const accepted = prepared?.kind === 'accepted' ? prepared.route : undefined;
      const aperture = acceptedLocalAperture(accepted);
      const routeRequest = localIntent ?? { kind: 'selected-map' as const };
      const preview = travelToSelectedDestination(source, environment, routeRequest, accepted, true);
      if (preview === source) {
        reportError('Departure is unavailable with the current route or fuel reserve.');
        return;
      }
      const spatial = scenes.projectPlayer(source);
      const startedAt = performance.now();
      const travel = createTravelPresentation(
        source,
        preview,
        gameModule,
        spatial,
        request,
        startedAt,
        routeRequest,
        aperture
      );
      const hold = createDepartureHold(options.departureDurationMs);
      const sessionRevision = store.getState().sessionRevision;
      const originSystemId = player.location.systemId;
      const destinationSystemId = selectPlayerEntity(preview).location.systemId;
      operation = {
        kind: 'preparing',
        sessionRevision,
        originSystemId,
        destinationSystemId,
        hold,
        localIntent,
        acceptedLocalRoute: accepted,
      };
      publish({ phase: 'loading', travel, error: null, errorKind: null });
      // The cue accompanies accepted departure, not the later paid arrival.
      // Play within the input turn; preload/hold never postpone it. Cancellation
      // stops it even if preparation fails before any world change is committed.
      audio.play();
      // The live world advances during the departure, so currency is the same
      // session, a still-active player and the unchanged origin system. Whether
      // the route and fuel still permit the journey is decided by the store's
      // own commit-time revalidation below, never by world identity.
      const isCurrent = () => {
        const state = store.getState();
        return (
          active &&
          revision === request &&
          operation?.kind === 'preparing' &&
          state.sessionRevision === operation.sessionRevision &&
          state.world?.status === 'active' &&
          selectPlayerEntity(state.world).location.systemId === operation.originSystemId
        );
      };
      void Promise.all([scenes.prepare(preview, 'travel').then(isCurrent), hold.done])
        .then(([prepared]) => {
          if (!prepared || !isCurrent()) {
            if (active && revision === request) {
              cancelOperation();
              publish({ phase: 'ready', travel: null });
            }
            return;
          }
          const departed = store.getState().world!;
          // The store rolls back any failure during its own publication. This
          // lifecycle takes ownership only after receiving the arrival handle.
          const arrival = store.getState().travelToSelectedDestination(localIntent, accepted);
          if (!arrival) {
            cancelOperation();
            publish({ phase: 'ready', travel: null });
            reportError('Departure is no longer available.');
            return;
          }
          // Retain rollback ownership before presentation creation/publication,
          // so a failure after the debit still restores the complete departed world.
          operation = { kind: 'arriving', arrival };
          if (selectPlayerEntity(arrival).location.systemId !== destinationSystemId) {
            // Only the prepared destination may be entered; its scene was preloaded.
            cancelOperation();
            publish({ phase: 'ready', travel: null });
            reportError('Departure is no longer available.');
            return;
          }
          // The report describes the world actually committed, not the preview.
          publish({
            phase: 'arriving',
            travel: createTravelPresentation(
              departed,
              arrival,
              gameModule,
              spatial,
              request,
              startedAt,
              routeRequest,
              aperture
            ),
          });
        })
        .catch(error => {
          if (!active || revision !== request) return;
          cancelOperation();
          publish({ phase: 'ready', travel: null });
          reportError(
            `Destination assets could not load: ${error instanceof Error ? error.message : String(error)}. Try again.`,
            'assets'
          );
        });
    } catch (error) {
      cancelOperation();
      publish({ phase: 'ready', travel: null });
      reportError(error instanceof Error ? error.message : String(error));
    }
  };

  return Object.freeze({
    getSnapshot: view.getState,
    subscribe: (listener: () => void) => view.subscribe(listener),
    // React may replay scene effects. A disposed request stays invalid even
    // when this same controller is activated for the next effect lifetime.
    activate: () => {
      active = true;
    },
    dispose: () => {
      if (!active) return;
      active = false;
      cancelOperation();
      publish({ phase: 'ready', travel: null });
    },
    isBusy,
    isArriving: () => operation !== null,
    /** True while the departure artwork plays: the world advances, but the
     * player ship is under warp and receives only idle controls. */
    isDeparting: () => operation?.kind === 'preparing',
    /** Fixed updates pause only after the paid commit: while the destination
     * view becomes ready and while its arrival report awaits dismissal. */
    pausesWorld: () => isBusy() && operation?.kind !== 'preparing',
    shouldHidePlayer: () => Boolean(options.hidePlayerDuringDeparture && operation?.kind === 'preparing'),
    depart,
    dismiss: () => {
      if (!active || operation) return;
      publish({ travel: null });
    },
    onViewReady: (systemId: number | 'empty') => {
      if (!active || operation?.kind !== 'arriving') return;
      const { arrival } = operation;
      if (store.getState().world !== arrival || selectPlayerEntity(arrival).location.systemId !== systemId) return;
      store.getState().finishTravel(arrival);
      scenes.confirmVisit(arrival);
      operation = null;
      publish({ phase: 'ready' });
      onArrivalSettled();
    },
    onViewError: (error: Error, systemId: number | 'empty') => {
      if (!active || operation?.kind !== 'arriving') return;
      if (selectPlayerEntity(operation.arrival).location.systemId !== systemId) return;
      cancelOperation();
      publish({ phase: 'ready', travel: null });
      reportError(`Destination view failed to load: ${error.message}. Travel was cancelled; try again.`, 'view');
    },
  });
}
