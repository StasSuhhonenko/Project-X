/**
 * Scene-owned image preflight and exact replacement rollback.
 *
 * Phases (see `isBusy`/`pausesWorld`):
 * 1. Preflight: the new vessel's artwork loads against a detached preview. The
 *    world keeps running while the host locks commands, saves and canvas input.
 * 2. Commit: once the art is ready, the intent is revalidated against the
 *    then-current world (same session, vessel, system, planet and, for a
 *    station offer, that station still selected; for fleet, the same roster
 *    revision; for Transport, the session and system). The store recomputes
 *    the command against the live world before publishing.
 * 3. Replacement: the committed world waits, paused, until the remounted
 *    renderer acknowledges the new vessel, so a view failure can restore the
 *    exact pre-command world. This short pause is a host adaptation.
 */
import { createStore } from 'zustand/vanilla';
import type { GameModule } from '../content/game-module';
import { devFreeze } from '../simulation/dev-checks';
import {
  acquireFleetShip,
  FleetAcquisitionIntentSchema,
  isFleetAcquisitionIntentCurrent,
  quoteFleetAcquisition,
  type FleetAcquisitionIntent,
} from '../simulation/features/fleet';
import { transport } from '../simulation/features/transport';
import {
  isVesselPurchaseIntentCurrent,
  purchaseVessel,
  VesselPurchaseIntentSchema,
  type VesselPurchaseIntent,
} from '../simulation/features/vessel-purchase';
import { selectPlayerEntity, type WorldState } from '../simulation/model/world-state';
import type { AppStore } from './app-store';

interface VesselPurchaseView {
  readonly busy: boolean;
  readonly error: string | null;
  readonly fleetBusy: boolean;
  readonly fleetMessage: string | null;
  readonly viewRevision: number;
  /** Successful player-vessel replacements only; fleet changes and rollbacks omit it. */
  readonly playerVesselRevision: number;
  /** Confirmed purchases only; captures and rolled-back preflights omit it. */
  readonly fleetAcquisitionRevision: number;
}

export function createVesselPurchaseLifecycle(
  store: AppStore,
  gameModule: GameModule,
  resetInput: () => void,
  load: (world: WorldState) => Promise<void>
) {
  const view = createStore<VesselPurchaseView>(() =>
    devFreeze({
      busy: false,
      error: null,
      fleetBusy: false,
      fleetMessage: null,
      viewRevision: 0,
      playerVesselRevision: 0,
      fleetAcquisitionRevision: 0,
    })
  );
  let active = true;
  let revision = 0;
  let replacement: WorldState | null = null;
  let kind: 'self' | 'fleet' = 'self';
  const isBusy = () => view.getState().busy || view.getState().fleetBusy;
  /** Only the committed replacement holds the world (phase 3). */
  const pausesWorld = () => replacement !== null;
  const publish = (
    busy: boolean,
    error: string | null = null,
    replaceView = false,
    playerReplaced = false,
    fleetAcquired = false
  ) => {
    view.setState(
      devFreeze({
        busy: kind === 'self' && busy,
        error: kind === 'self' ? error : null,
        fleetBusy: kind === 'fleet' && busy,
        fleetMessage: kind === 'fleet' ? error : null,
        viewRevision: view.getState().viewRevision + (replaceView ? 1 : 0),
        playerVesselRevision: view.getState().playerVesselRevision + (playerReplaced ? 1 : 0),
        fleetAcquisitionRevision: view.getState().fleetAcquisitionRevision + (fleetAcquired ? 1 : 0),
      }),
      true
    );
    resetInput();
  };
  const rollback = () => {
    if (replacement) store.getState().rollbackVesselPurchase(replacement);
    replacement = null;
  };
  /** Purchases and Transport share one prepared-art and rollback lifecycle.
   * Preview worlds are detached: no debit or world draw is published by preflight. */
  const preflight = (
    preview: WorldState,
    isCurrent: (world: WorldState, session: number) => boolean,
    commit: () => WorldState | null,
    messages = {
      stale: 'The purchase offer has changed. Try again.',
      unavailable: 'The purchase is no longer available.',
    }
  ) => {
    const request = ++revision;
    publish(true);
    const fail = (error: unknown) => {
      if (!active || revision !== request) return;
      rollback();
      publish(
        false,
        `Vessel artwork could not load: ${error instanceof Error ? error.message : String(error)}. Try again.`
      );
    };
    try {
      void load(preview)
        .then(() => {
          if (!active || revision !== request) return;
          const state = store.getState();
          if (!state.world || state.world.status !== 'active' || !isCurrent(state.world, state.sessionRevision)) {
            publish(false, messages.stale);
            return;
          }
          replacement = commit();
          if (!replacement) {
            publish(false, messages.unavailable);
            return;
          }
          publish(true, null, true);
        })
        .catch(fail);
    } catch (error) {
      fail(error);
    }
  };
  return Object.freeze({
    getSnapshot: view.getState,
    subscribe: (listener: () => void) => view.subscribe(listener),
    isBusy,
    pausesWorld,
    activate: () => {
      active = true;
    },
    dispose: () => {
      active = false;
      revision += 1;
      rollback();
      publish(false);
    },
    transport: (): boolean => {
      if (!active || isBusy()) return false;
      kind = 'self';
      const state = store.getState();
      const source = state.world;
      if (!source || source.status !== 'active') return false;
      const preview = transport(source, gameModule);
      // Transport keeps firing-channel ownership unless it replaces the vessel.
      // The reference also distinguishes a same-hull reward refit from an ordinary
      // transport outcome, without re-running the module's victory policy.
      if (selectPlayerEntity(preview).armament === selectPlayerEntity(source).armament)
        return store.getState().transportToSurface();
      const sessionRevision = state.sessionRevision;
      const systemId = selectPlayerEntity(source).location.systemId;
      const vesselDefinitionId = selectPlayerEntity(preview).definitionId;
      preflight(
        preview,
        (world, session) => session === sessionRevision && selectPlayerEntity(world).location.systemId === systemId,
        () => store.getState().transportToSurfaceWithRefit(vesselDefinitionId),
        { stale: 'The Transport destination has changed. Try again.', unavailable: 'Transport has changed. Try again.' }
      );
      return true;
    },
    purchase: (input: VesselPurchaseIntent) => {
      if (!active || isBusy()) return;
      kind = 'self';
      const intent = VesselPurchaseIntentSchema.parse(input);
      const state = store.getState();
      const source = state.world;
      if (!source || !isVesselPurchaseIntentCurrent(source, state.sessionRevision, intent)) return;
      const preview = purchaseVessel(source, gameModule, intent.vesselDefinitionId, intent.stationEntityId);
      if (preview === source) {
        publish(false, 'This vessel cannot be purchased with the current standing, cargo or resources.');
        return;
      }
      preflight(
        preview,
        (world, session) => isVesselPurchaseIntentCurrent(world, session, intent),
        () => store.getState().purchaseVessel(intent)
      );
    },
    acquireFleet: (input: FleetAcquisitionIntent) => {
      if (!active || isBusy()) return;
      kind = 'fleet';
      const intent = FleetAcquisitionIntentSchema.parse(input);
      const state = store.getState();
      const source = state.world;
      if (!source || !isFleetAcquisitionIntentCurrent(source, state.sessionRevision, intent)) return;
      const decision = quoteFleetAcquisition(source, gameModule, intent.vesselDefinitionId, intent.stationEntityId);
      if (!decision || decision.refusal !== null) {
        publish(false, decision?.refusal ?? 'This fleet offer is unavailable.');
        return;
      }
      const preview = acquireFleetShip(source, gameModule, intent);
      if (!preview) {
        publish(false, 'This fleet offer is no longer available.');
        return;
      }
      preflight(
        preview,
        (world, session) => isFleetAcquisitionIntentCurrent(world, session, intent),
        () => store.getState().acquireFleetShip(intent)
      );
    },
    onViewReady: (definitionId: number) => {
      if (!replacement || selectPlayerEntity(replacement).definitionId !== definitionId) return;
      store.getState().finishVesselPurchase(replacement);
      replacement = null;
      publish(false, null, false, kind === 'self', kind === 'fleet');
    },
    onViewError: (error: Error, definitionId: number) => {
      if (!replacement || selectPlayerEntity(replacement).definitionId !== definitionId) return;
      rollback();
      publish(false, `The replacement view could not start: ${error.message}. Try again.`, true);
    },
  });
}
