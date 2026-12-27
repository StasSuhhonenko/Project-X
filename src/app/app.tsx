/** React scene composition and lifecycle for the current playable slice.
 *
 * Scene transitions are host-owned: selecting a world (start, load, restart) is
 * immediate, but the new scene mounts invisibly beneath the previous screen and
 * is revealed in one step once its presentation and first spatial frame are
 * ready (see scene-reveal.ts). The previous screen stays complete meanwhile. */
import {
  cloneElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { GameModule } from '../content/game-module';
import { createAsteroidIntents } from '../features/asteroids/asteroid-intent';
import { createCargoDiscardIntent } from '../features/cargo/cargo-intent';
import { createMissionIntents } from '../features/missions/mission-intent';
import { selectMissionInputs, selectMissionView } from '../features/missions/mission-view';
import { createPowerAllocationIntent } from '../features/power/power-intent';
import { selectPowerAllocation } from '../features/power/power-view';
import { createStandDownIntent } from '../features/stand-down/stand-down-intent';
import {
  selectCargoHoldView,
  selectCommerceInputs,
  selectCommodityMarketView,
  selectResourceSaleInputs,
  selectResourceSalesView,
} from '../features/trade/cargo-trade-view';
import { selectPurchaseView } from '../features/trade/purchase-view';
import { createCargoTradeIntent, createPurchaseIntent } from '../features/trade/trade-intent';
import { selectLocalRouteObjects } from '../features/travel/local-routes';
import { createLocalRouteIntents, createRouteIntents } from '../features/travel/route-intent';
import { selectRouteView } from '../features/travel/route-view';
import { createTravelDismissIntent } from '../features/travel/travel-intent';
import type { SaveSlotPolicy } from '../persistence/save-slot-policy';
import type { BrowserAudio } from '../platform/browser/browser-audio';
import { createBrowserSimulationLifecycle } from '../platform/browser/browser-simulation-lifecycle';
import { createKeyboardControls, type KeyboardControls } from '../platform/keyboard/keyboard-controls';
import { createTouchPlayerControls } from '../platform/touch/touch-player-controls';
import { createPresentedFrameSource } from '../rendering/contracts/presented-frame';
import type {
  SpatialActivation,
  SpatialPresentation,
  SpatialStill,
  SpatialView,
} from '../rendering/contracts/spatial-presentation';
import { combinePlayerControls, IDLE_PLAYER_CONTROLS } from '../simulation/commands/player-controls';
import { devFreeze } from '../simulation/dev-checks';
import type {
  DeletePlanIntent,
  PlanPurchaseIntent,
  StartConstructionIntent,
} from '../simulation/features/construction';
import { effectivePresentationDefinition } from '../simulation/features/effective-stations';
import { selectFireTargetContext } from '../simulation/features/fire-target';
import { isSelectableWorldEntity } from '../simulation/model/world-schema';
import { canSelectNpc, selectPlayerEntity } from '../simulation/model/world-state';
import { createActorDeathSource } from '../ui/actor-death-source';
import { selectCommunicationView } from '../ui/communication-selector';
import { selectConstructionView } from '../ui/construction-view';
import { selectPlanetContactView, selectSelectedContactView } from '../ui/contact-view';
import type { EntryPresentation } from '../ui/entry-presentation';
import { selectEquipmentView } from '../ui/equipment-view';
import { selectFleetManagementView } from '../ui/fleet-management-view';
import { selectFleetInputs, selectFleetView } from '../ui/fleet-view';
import { selectGameHudView } from '../ui/game-hud-view';
import { GameViewport } from '../ui/game-viewport';
import type { GameplayPresentation, PresentationReadiness } from '../ui/gameplay-presentation';
import {
  TravelPresentationOptionsSchema,
  type GameplayClient,
  type PreparedGameplayClient,
  type TravelPresentationOptions,
} from '../ui/module-client';
import { PlayerDeathScreen } from '../ui/player-death-screen';
import { selectProgressionView } from '../ui/progression-view';
import { selectRepairView } from '../ui/repair-view';
import { useSavePanel } from '../ui/save-panel';
import { selectSelectedTargetView } from '../ui/selected-target-view';
import { selectSpatialOverview, type WorldActivation } from '../ui/spatial-overview-view';
import { selectSystemStandingView } from '../ui/system-standing-view';
import type { TerminalPresentation } from '../ui/terminal-presentation';
import { createPlayerTouchLayout, selectPlayerSpeedGauge } from '../ui/touch-controls/player-touch-layout';
import { TouchControls } from '../ui/touch-controls/touch-controls';
import { selectVesselOffers } from '../ui/vessel-purchase-view';
import { createWorldPublicationSource } from '../ui/world-publication-source';
import type { AppStore } from './app-store';
import { useAppStore } from './app-store-context';
import { createCommunicationCueLifetime } from './communication-cue-intent';
import { createDeathSceneHold } from './death-scene-hold';
import { createEntryStartIntent } from './entry-start-intent';
import { GameSceneErrorBoundary } from './game-scene-error-boundary';
import type { SaveSession } from './save-session';
import { createScenePreparation } from './scene-preparation';
import { createSceneRevealGate, type SceneRevealGate } from './scene-reveal';
import { createSceneSound } from './scene-sound';
import { createTerminalIntents, selectTerminalView } from './terminal-presentation';
import { createTravelLifecycle } from './travel-lifecycle';
import { createVesselPurchaseLifecycle } from './vessel-purchase-lifecycle';

type AppProps = {
  readonly audio?: BrowserAudio;
  readonly audioTools?: ReactNode;
  readonly store: AppStore;
  readonly gameModule: GameModule;
  readonly entryPresentation: EntryPresentation;
  /** Validated module save-slot policy; absent keeps the single browser slot. */
  readonly saveSlotPolicy?: SaveSlotPolicy | null;
} & (
  | { readonly loadGameplay: () => Promise<PreparedGameplayClient> }
  | {
      /** Prepared injection remains useful for embedded hosts and renderer-free tests. */
      readonly spatial: SpatialPresentation;
      readonly gameplayPresentation: GameplayPresentation;
      readonly terminalPresentation?: TerminalPresentation | undefined;
    }
);

/** Connect the selected entry to validated commands and host save operations. */
export function App(props: AppProps) {
  const { store, gameModule, entryPresentation: Entry, audio, audioTools, saveSlotPolicy = null } = props;
  const entrySound = useMemo(() => createSceneSound(audio, gameModule.definition.audio?.sounds), [audio, gameModule]);
  const entryPublicationSource = useMemo(() => createWorldPublicationSource(store), [store]);
  const loadGameplay = 'loadGameplay' in props ? props.loadGameplay : null;
  const [client, setClient] = useState<
    (GameplayClient & { readonly travelOptions?: TravelPresentationOptions }) | null
  >(() =>
    'spatial' in props
      ? {
          spatial: props.spatial,
          GameplayPresentation: props.gameplayPresentation,
          TerminalPresentation: props.terminalPresentation,
        }
      : null
  );
  const [clientError, setClientError] = useState<string | null>(null);
  const [clientAttempt, setClientAttempt] = useState(0);
  const screen = useAppStore(state => state.screen);
  const worldStatus = useAppStore(state => state.world?.status ?? null);
  const sessionRevision = useAppStore(state => state.sessionRevision);

  // No scene, scheduler or input service mounts until preparation succeeds.
  // Leaving/replacing a session invalidates its callback, while the selected
  // module retains a successful prepared client for a later start or restore.
  useEffect(() => {
    if (screen !== 'game' || client || !loadGameplay) return;
    let current = true;
    setClientError(null);
    void loadGameplay().then(
      loaded => {
        if (current) setClient(loaded);
      },
      error => {
        if (current) setClientError(error instanceof Error ? error.message : String(error));
      }
    );
    return () => {
      current = false;
    };
  }, [screen, sessionRevision, client, loadGameplay, clientAttempt]);
  // Background warmup once the entry is complete. It never mounts a scene, and
  // a failure stays silent here because an explicit start retries the loader.
  const warmed = useRef(false);
  const onEntryPrepared = useCallback(() => {
    if (warmed.current || !loadGameplay) return;
    warmed.current = true;
    void loadGameplay().catch(() => {
      warmed.current = false;
    });
  }, [loadGameplay]);
  const [transitionCover, setTransitionCover] = useState<TransitionCover | null>(null);
  const holdDurationMs = client?.GameplayPresentation.deathHoldDurationMs ?? 0;
  const deathHold = useMemo(() => createDeathSceneHold(store, holdDurationMs), [store, holdDurationMs]);
  useEffect(deathHold.activate, [deathHold]);
  const holdingDeath = useSyncExternalStore(deathHold.subscribe, deathHold.getSnapshot, deathHold.getSnapshot);
  // One gate per session revision, scene attempt and client (see scene-reveal.ts).
  const [sceneAttempt, setSceneAttempt] = useState(0);
  const gateKey = `${sessionRevision}:${sceneAttempt}:${client ? 'client' : 'none'}`;
  const gates = useRef<{ readonly key: string; readonly gate: SceneRevealGate } | null>(null);
  if (gates.current?.key !== gateKey) gates.current = { key: gateKey, gate: createSceneRevealGate() };
  const gate = gates.current.gate;
  const reveal = useSyncExternalStore(gate.subscribe, gate.getSnapshot, gate.getSnapshot);
  // A restored terminal session needs no gameplay scene preparation.
  const revealed = screen === 'game' && (worldStatus === 'player-destroyed' || reveal.phase === 'revealed');
  const transitioning = screen === 'game' && !revealed;
  // Where the player came from decides what stays visible during preparation.
  const origin = useRef<'menu' | 'game'>('menu');
  if (screen === 'main-menu') origin.current = 'menu';
  if (revealed) origin.current = 'game';
  useEffect(() => {
    if (revealed || screen === 'main-menu') setTransitionCover(null);
  }, [revealed, screen]);
  const returnToMenu = useAppStore(state => state.returnToMenu);
  // Cancel affects only the session it was offered for; a replacement session
  // published meanwhile keeps its own transition.
  const cancelTransition = useCallback(() => {
    const state = store.getState();
    if (state.screen === 'game' && state.sessionRevision === sessionRevision) returnToMenu();
  }, [store, sessionRevision, returnToMenu]);
  const retryTransition = useCallback(() => {
    if (clientError) {
      setClientAttempt(value => value + 1);
      return;
    }
    setSceneAttempt(value => value + 1);
  }, [clientError]);
  const saveBlocked = useRef<() => boolean>(() => false);
  const savePanel = useSavePanel({
    store,
    gameModule,
    policy: saveSlotPolicy,
    canSave: screen === 'game' && worldStatus === 'active',
    isSaveBlocked: () => saveBlocked.current(),
  });
  const { tools: saveTools, notice: saveNotice, session: saveSession } = savePanel;
  const startGame = useMemo(
    () => createEntryStartIntent(store, sessionRevision, saveSession.startNewGame),
    [store, sessionRevision, saveSession]
  );
  const showEntry = screen === 'main-menu' || (transitioning && origin.current === 'menu');
  useLayoutEffect(() => {
    if (!showEntry || transitioning) return;
    entrySound.activate();
    return entrySound.deactivate;
  }, [entrySound, showEntry, transitioning]);

  return (
    <div className="app-shell">
      {saveNotice}
      {/* One stable slot keeps the entry mounted (drafts, focus, controller
          state) while it covers a preparing scene; only its layer changes. */}
      <div
        className={transitioning ? 'app-transition-layer' : 'app-entry-layer'}
        inert={transitioning}
        aria-hidden={transitioning || undefined}
      >
        {showEntry && (
          <Entry
            definition={gameModule.definition}
            sound={entrySound.player}
            worldPublicationSource={entryPublicationSource}
            revealed={!transitioning}
            audioTools={audioTools}
            onStart={startGame}
            saveTools={transitioning ? null : saveTools}
            saveSlots={savePanel.slots}
            onPrepared={onEntryPrepared}
          />
        )}
        {transitioning && !showEntry && <TransitionStill cover={transitionCover} />}
      </div>
      {transitioning && (
        <SceneTransitionStatus
          key={`${sessionRevision}:${sceneAttempt}:${clientAttempt}`}
          error={clientError ?? reveal.error}
          onRetry={retryTransition}
          onCancel={cancelTransition}
        />
      )}
      {screen === 'game' && client && worldStatus === 'player-destroyed' && !holdingDeath && (
        <GameSceneErrorBoundary key={`terminal-${sessionRevision}`} onReturnToMenu={returnToMenu} saveTools={saveTools}>
          <TerminalScene
            store={store}
            gameModule={gameModule}
            presentation={client.TerminalPresentation ?? PlayerDeathScreen}
            spatial={client.spatial}
            saveTools={saveTools}
            startNewGame={saveSession.startNewGame}
          />
        </GameSceneErrorBoundary>
      )}
      {screen === 'game' && client && (worldStatus !== 'player-destroyed' || holdingDeath) && (
        <div
          className="app-scene"
          data-scene-revealed={revealed}
          inert={!revealed || holdingDeath}
          aria-hidden={!revealed || undefined}
        >
          <GameSceneErrorBoundary
            key={`${sessionRevision}:${sceneAttempt}`}
            onReturnToMenu={returnToMenu}
            saveTools={saveTools}
          >
            <GameScene
              audio={audio}
              audioTools={audioTools}
              store={store}
              gameModule={gameModule}
              gameplayPresentation={client.GameplayPresentation}
              preparedTravelOptions={client.travelOptions}
              spatial={client.spatial}
              saveTools={saveTools}
              saveBlocked={saveBlocked}
              onArrivalSettled={saveSession.autosave}
              onTransitionCover={setTransitionCover}
              revealed={revealed}
              revealGate={gate}
            />
          </GameSceneErrorBoundary>
        </div>
      )}
    </div>
  );
}

/** A canvas copy of the previous view, placed exactly where it was. */
type TransitionCover = { readonly still: SpatialStill };

function TransitionStill({ cover }: { readonly cover: TransitionCover | null }) {
  // A canvas displays synchronously; attaching the detached copy avoids the
  // asynchronous image decode that would otherwise leave one blank frame.
  const attach = useCallback(
    (host: HTMLDivElement | null) => {
      if (!host || !cover) return;
      const { image, bounds } = cover.still;
      Object.assign(image.style, {
        position: 'fixed',
        left: `${bounds.x}px`,
        top: `${bounds.y}px`,
        width: `${bounds.width}px`,
        height: `${bounds.height}px`,
      });
      host.replaceChildren(image);
    },
    [cover]
  );
  return <div className="app-transition-still" ref={attach} />;
}

/** Busy feedback appears only when preparation takes noticeable time, so a warm
 * start reveals directly. Failures show at once with retry and cancel. */
export const SCENE_TRANSITION_STATUS_DELAY_MS = 300;

function SceneTransitionStatus({
  error,
  onRetry,
  onCancel,
}: {
  readonly error: string | null;
  readonly onRetry: () => void;
  readonly onCancel: () => void;
}) {
  const [due, setDue] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setDue(true), SCENE_TRANSITION_STATUS_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!error && !due) return null;
  return (
    <div className="app-transition-status" role={error ? 'alert' : 'status'}>
      <span>{error ? `The game could not be prepared: ${error}` : 'Preparing game…'}</span>
      {error && <button onClick={onRetry}>Retry</button>}
      <button onClick={onCancel}>{error ? 'Return to menu' : 'Cancel'}</button>
    </div>
  );
}

/** A separate subtree ensures death disposes every active gameplay service first. */
function TerminalScene({
  store,
  gameModule,
  presentation: Presentation,
  saveTools,
  spatial,
  startNewGame,
}: {
  readonly spatial: SpatialPresentation;
  readonly store: AppStore;
  readonly gameModule: GameModule;
  readonly presentation: TerminalPresentation;
  readonly saveTools: ReactNode;
  readonly startNewGame: SaveSession['startNewGame'];
}) {
  const [startedAtMs] = useState(() => performance.now());
  const world = useAppStore(state => state.world);
  const sessionRevision = useAppStore(state => state.sessionRevision);
  const terminal = useMemo(
    () =>
      selectTerminalView(
        { ...store.getState(), world, sessionRevision },
        gameModule,
        startedAtMs,
        spatial.projectPlayer
      ),
    [store, gameModule, startedAtMs, world, sessionRevision, spatial]
  );
  const intents = useMemo(
    () => (world ? createTerminalIntents(store, world, sessionRevision, startNewGame) : null),
    [store, world, sessionRevision, startNewGame]
  );
  if (!terminal || !intents) return null;
  return (
    <Presentation
      definition={gameModule.definition}
      terminal={terminal}
      onReturnToMenu={intents.onReturnToMenu}
      onRestart={intents.onRestart}
      saveTools={saveTools}
    />
  );
}

/**
 * Owns services whose lifetime is exactly one active game scene. Unmounting the
 * scene removes keyboard listeners, stops animation scheduling, and lets the
 * viewport dispose its Pixi resources independently.
 */
function GameScene({
  audio,
  audioTools,
  store,
  gameModule,
  gameplayPresentation: Presentation,
  preparedTravelOptions,
  saveTools,
  saveBlocked,
  onArrivalSettled,
  onTransitionCover,
  spatial,
  revealed,
  revealGate,
}: {
  readonly spatial: SpatialPresentation;
  readonly store: AppStore;
  readonly gameModule: GameModule;
  readonly audio: BrowserAudio | undefined;
  readonly audioTools: ReactNode;
  readonly gameplayPresentation: GameplayPresentation;
  readonly preparedTravelOptions: TravelPresentationOptions | undefined;
  readonly saveTools: ReactNode;
  readonly saveBlocked: RefObject<() => boolean>;
  /** Host autosave once per committed arrival, as its report appears. */
  readonly onArrivalSettled: () => void;
  /** Receives a still of this scene when another session replaces it in-game. */
  readonly onTransitionCover: (cover: TransitionCover) => void;
  /** False while this scene prepares invisibly; no ticks or input until true. */
  readonly revealed: boolean;
  readonly revealGate: SceneRevealGate;
}) {
  const viewKey = useAppStore(state => (state.world ? selectPlayerEntity(state.world).location.systemId : 'empty'));
  // Each visit gets fresh handles; outgoing callbacks cannot sound a new visit.
  const moduleSound = useMemo(
    () => createSceneSound(audio, viewKey === 'empty' ? undefined : gameModule.definition.audio?.sounds),
    [audio, gameModule, viewKey]
  );
  useLayoutEffect(() => {
    if (!revealed) return;
    moduleSound.activate();
    return moduleSound.deactivate;
  }, [moduleSound, revealed]);
  const sceneSound = useMemo(() => createSceneSound(audio, gameModule.definition.audio?.sounds), [audio, gameModule]);
  useLayoutEffect(() => {
    if (!revealed) return;
    sceneSound.activate();
    return sceneSound.deactivate;
  }, [sceneSound, revealed]);
  const viewRef = useRef<SpatialView | null>(null);
  const lastPresentation = useRef<ReactElement<import('../ui/gameplay-presentation').GameplayPresentationProps> | null>(
    null
  );
  const [presentedFrames] = useState(createPresentedFrameSource);
  const keyboardRef = useRef<KeyboardControls | null>(null);
  // Touch holds come from the overlay's callbacks and need no listeners, so the
  // source lives as long as the scene.
  const [touch] = useState(createTouchPlayerControls);
  // Flight input requires both presentation availability and a revealed scene.
  const inputAvailableRef = useRef(false);
  const presentationInputRef = useRef(false);
  // The touch overlay renders from this; the frame loop keeps reading the ref.
  const [presentationInput, setPresentationInput] = useState(false);
  // Read by the frame loop; the latest committed value is the one that counts.
  const revealedRef = useRef(revealed);
  revealedRef.current = revealed;
  if (store.getState().world?.status !== 'active') inputAvailableRef.current = false;
  const resetInput = useCallback(() => {
    keyboardRef.current?.reset();
    touch.reset();
  }, [touch]);
  const onInputAvailabilityChange = useCallback(
    (available: boolean) => {
      presentationInputRef.current = available;
      inputAvailableRef.current = available && revealedRef.current && store.getState().world?.status === 'active';
      setPresentationInput(available);
      resetInput();
    },
    [resetInput]
  );
  useEffect(() => {
    inputAvailableRef.current = presentationInputRef.current && revealed && store.getState().world?.status === 'active';
    // Keys pressed over the previous screen must not steer the revealed ship.
    resetInput();
  }, [revealed, resetInput]);
  const onPresentationReadyChange = useCallback(
    (readiness: PresentationReadiness) => revealGate.reportPresentation(readiness),
    [revealGate]
  );
  const scenes = useMemo(() => createScenePreparation(spatial, store.getState), [spatial, store]);
  const travelOptions = useMemo(
    () =>
      preparedTravelOptions ??
      TravelPresentationOptionsSchema.parse(Presentation.travelPresentation ?? { departureDurationMs: 0 }),
    [Presentation, preparedTravelOptions]
  );
  // Read through a ref: a new callback identity must not replace the lifecycle
  // and abandon an arrival in progress.
  const arrivalSettled = useRef(onArrivalSettled);
  arrivalSettled.current = onArrivalSettled;
  const travelLifecycle = useMemo(
    () =>
      createTravelLifecycle(
        store,
        gameModule,
        travelOptions,
        resetInput,
        scenes,
        sceneSound.assetCue(gameModule.definition.audio?.travel),
        () => arrivalSettled.current()
      ),
    [store, gameModule, travelOptions, resetInput, scenes, sceneSound]
  );
  const vesselPurchase = useMemo(
    () => createVesselPurchaseLifecycle(store, gameModule, resetInput, scenes.prepare),
    [store, gameModule, resetInput, scenes]
  );
  useEffect(() => {
    // A retained arrival report does not block saving: the world is committed
    // and the snapshot never includes the report. Only pending operations do.
    saveBlocked.current = () => vesselPurchase.isBusy() || travelLifecycle.isArriving();
    return () => {
      saveBlocked.current = () => false;
    };
  }, [saveBlocked, vesselPurchase, travelLifecycle]);
  const fleetInputs = useAppStore(useShallow(selectFleetInputs));
  const fleetView = useMemo(
    () => (fleetInputs ? selectFleetView(store.getState(), gameModule) : null),
    [store, gameModule, fleetInputs]
  );
  const fleetManagement = useAppStore(state => selectFleetManagementView(state, gameModule));
  const vesselPurchaseView = useSyncExternalStore(
    vesselPurchase.subscribe,
    vesselPurchase.getSnapshot,
    vesselPurchase.getSnapshot
  );
  const travelView = useSyncExternalStore(
    travelLifecycle.subscribe,
    travelLifecycle.getSnapshot,
    travelLifecycle.getSnapshot
  );
  const {
    travel,
    phase: travelPhase,
    error: travelError,
    errorKind: routeErrorKind,
    errorRevision: routeErrorRevision,
  } = travelView;
  const [frameFailure, setFrameFailure] = useState<{ readonly error: unknown } | null>(null);
  const [worldActivation, setWorldActivation] = useState<WorldActivation | null>(null);
  // A failed departure clears the payload while the same consumer stays
  // mounted. Its next accepted click still needs a new sequence number.
  const activationSequence = useRef(0);
  const [spatialHint, setSpatialHint] = useState('');
  useEffect(() => {
    if (travelPhase !== 'ready') setSpatialHint('');
  }, [travelPhase]);
  // Pointer navigation belongs to the scene that received it. A preload, failed
  // arrival or rollback must not replay the old click in a replacement view.
  useEffect(() => {
    if (travelPhase !== 'ready') setWorldActivation(null);
  }, [travelPhase]);
  const overviewWorld = useAppStore(state => state.world);
  const overviewState = useMemo(() => ({ ...store.getState(), world: overviewWorld }), [store, overviewWorld]);
  const vesselOffers = useMemo(() => selectVesselOffers(overviewState, gameModule), [gameModule, overviewState]);
  const construction = useMemo(() => selectConstructionView(overviewState, gameModule), [gameModule, overviewState]);
  const equipment = useMemo(() => selectEquipmentView(overviewState, gameModule), [gameModule, overviewState]);
  const constructionState = overviewWorld?.construction;
  const governmentState = overviewWorld?.governments;
  const presentationDefinition = useMemo(
    () => effectivePresentationDefinition(constructionState, gameModule, governmentState),
    [constructionState, gameModule, governmentState]
  );
  const spatialOverview = useMemo(
    () => selectSpatialOverview(overviewState, gameModule.definition),
    [gameModule, overviewState]
  );
  const onWorldActivate = useCallback(
    (contact: SpatialActivation | null) => {
      // A departing player is under warp: no new selection or contact.
      if (!contact || !inputAvailableRef.current || vesselPurchase.isBusy() || travelLifecycle.isBusy()) return;
      const world = store.getState().world;
      if (
        !world ||
        world.status !== 'active' ||
        !world.entities.some(entity => entity.id === contact.id && entity.kind === contact.kind)
      )
        return;
      setWorldActivation(devFreeze({ ...contact, sequence: ++activationSequence.current }));
    },
    [store, vesselPurchase, travelLifecycle]
  );
  const spatialSource = useMemo(
    () => ({
      getState: () => ({ world: store.getState().world, sessionRevision: store.getState().sessionRevision }),
      subscribe: (
        listener: (state: {
          readonly world: import('../simulation/model/world-state').WorldState | null;
          readonly sessionRevision: number;
        }) => void
      ) => store.subscribe(state => listener({ world: state.world, sessionRevision: state.sessionRevision })),
    }),
    [store]
  );
  const actorDeathSource = useMemo(() => createActorDeathSource(spatialSource), [spatialSource]);
  const worldPublicationSource = useMemo(() => createWorldPublicationSource(spatialSource), [spatialSource]);
  const onSelectTarget = useCallback(
    (id: string | null) => {
      if (!inputAvailableRef.current || vesselPurchase.isBusy() || travelLifecycle.isBusy()) return false;
      const world = store.getState().world;
      if (!world || world.status !== 'active' || world.selectedTargetEntityId === id) return false;
      const actor = id === null ? null : world.entities.find(entity => entity.id === id);
      // Recheck the live selection contract: samples can outlive removal,
      // departure or a cloak change between presentation and dispatch.
      if (id !== null && (!actor || !isSelectableWorldEntity(actor) || !canSelectNpc(world, actor))) return false;
      store.getState().selectTarget(id);
      return true;
    },
    [store, vesselPurchase, travelLifecycle]
  );
  const hud = useAppStore(useShallow(selectGameHudView));
  const powerAllocation = useAppStore(state => selectPowerAllocation(state.world));
  const playerDefinitionId = hud?.playerDefinitionId;
  const identity = useAppStore(state => (state.world ? selectPlayerEntity(state.world).identity : null));
  const target = useAppStore(useShallow(selectSelectedTargetView));
  const standing = useAppStore(useShallow(selectSystemStandingView));
  const progression = useAppStore(useShallow(selectProgressionView));
  const communication = useAppStore(useShallow(selectCommunicationView));
  const planetContact = useAppStore(useShallow(state => selectPlanetContactView(state, gameModule.definition)));
  const selectedContact = useAppStore(useShallow(selectSelectedContactView));
  const currentRepair = useAppStore(useShallow(state => selectRepairView(state, gameModule)));
  // Repair eligibility disappears at death; retain its last read-only display
  // during the scene hold so the mounted HUD is not removed with the offer.
  const lastRepair = useRef(currentRepair);
  if (currentRepair) lastRepair.current = currentRepair;
  const repair = currentRepair ?? lastRepair.current;
  const purchase = useAppStore(useShallow(state => selectPurchaseView(state, gameModule)));
  const commerceInputs = useAppStore(useShallow(selectCommerceInputs));
  const commodityMarket = useMemo(
    () => (commerceInputs ? selectCommodityMarketView(store.getState(), gameModule) : null),
    [store, gameModule, commerceInputs]
  );
  const cargoPods = useAppStore(state => (state.world ? selectPlayerEntity(state.world).inventory.cargo : null));
  const cargoHold = useMemo(
    () => (cargoPods && playerDefinitionId !== undefined ? selectCargoHoldView(store.getState(), gameModule) : null),
    [store, gameModule, cargoPods, playerDefinitionId]
  );
  const resourceInputs = useAppStore(useShallow(selectResourceSaleInputs));
  const resourceSales = useMemo(
    () => (resourceInputs ? selectResourceSalesView(store.getState(), gameModule) : null),
    [store, gameModule, resourceInputs]
  );
  const route = useAppStore(state => selectRouteView(state, gameModule));
  const sessionRevision = useAppStore(state => state.sessionRevision);
  useEffect(() => {
    // Initialize private input preferences before the first key can be sampled
    // in a new session or successfully attached replacement vessel.
    Presentation.sampleControls?.(IDLE_PLAYER_CONTROLS, {
      sessionRevision,
      vesselRevision: vesselPurchaseView.playerVesselRevision,
    });
  }, [Presentation, sessionRevision, vesselPurchaseView.playerVesselRevision]);
  const missionInputs = useAppStore(useShallow(selectMissionInputs));
  const missions = useMemo(
    () => (missionInputs ? selectMissionView(store.getState(), gameModule) : null),
    [store, gameModule, missionInputs]
  );
  const missionIntents = useMemo(
    () => createMissionIntents(store, missions, sessionRevision),
    [store, missions, sessionRevision]
  );
  const onCargoTrade = useMemo(
    () => createCargoTradeIntent(store, commodityMarket, sessionRevision),
    [store, commodityMarket, sessionRevision]
  );
  const onRequestStandDown = useMemo(() => createStandDownIntent(store, sessionRevision), [store, sessionRevision]);
  const onSetPowerAllocation = useMemo(
    () => createPowerAllocationIntent(store, sessionRevision),
    [store, sessionRevision, planetContact?.id]
  );
  const onDiscardCargo = useMemo(
    () => createCargoDiscardIntent(store, sessionRevision),
    [store, sessionRevision, planetContact?.id]
  );
  const onPurchaseCargo = useMemo(
    () => createPurchaseIntent(store, purchase, sessionRevision),
    [store, purchase, sessionRevision]
  );
  const playerSpatial = useAppStore(useShallow(state => (state.world ? scenes.projectPlayer(state.world) : null)));
  const onBeginRepair = useAppStore(state => state.beginRepair);
  const onCancelRepair = useAppStore(state => state.cancelRepair);
  const onClearTarget = useCallback(() => store.getState().selectTarget(null), [store]);
  const returnToMenu = useAppStore(state => state.returnToMenu);
  useEffect(() => {
    viewRef.current?.setPlayerVisible?.(
      store.getState().world?.status !== 'active' || !travelLifecycle.shouldHidePlayer()
    );
  }, [travelLifecycle, travelView]);
  const communicationCue = useMemo(
    () =>
      createCommunicationCueLifetime(
        store,
        sessionRevision,
        typeof viewKey === 'number' ? viewKey : null,
        () => moduleSound.assetCue(gameModule.definition.audio?.communication),
        travelLifecycle.isBusy
      ),
    [store, sessionRevision, viewKey, gameModule, travelLifecycle, moduleSound]
  );
  const onPlayCommunicationCue = useMemo(() => {
    const play = communicationCue.intent(communication?.sequence ?? null);
    // No gameplay audio while the scene is still hidden beneath another screen.
    return (sequence: number) => {
      if (revealedRef.current) play(sequence);
    };
  }, [communicationCue, communication?.sequence]);
  useEffect(() => {
    communicationCue.activate();
    return () => communicationCue.deactivate();
  }, [communicationCue]);
  const onViewReady = useCallback(
    (view: SpatialView | null) => {
      viewRef.current = view;
      view?.setPlayerVisible?.(!travelLifecycle.shouldHidePlayer());
      resetInput();
      if (view) {
        travelLifecycle.onViewReady(viewKey);
        if (playerDefinitionId !== undefined) vesselPurchase.onViewReady(playerDefinitionId);
      }
    },
    [travelLifecycle, vesselPurchase, playerDefinitionId, viewKey, resetInput]
  );
  const onViewError = useCallback(
    (error: Error) => {
      if (!revealedRef.current) revealGate.reportFailure(error);
      if (vesselPurchase.isBusy() && playerDefinitionId !== undefined) {
        vesselPurchase.onViewError(error, playerDefinitionId);
        return;
      }
      travelLifecycle.onViewError(error, viewKey);
    },
    [travelLifecycle, vesselPurchase, playerDefinitionId, viewKey, revealGate]
  );
  // Capture a still synchronously when a replacement session is published while
  // the game screen stays up, so the cover is complete in the very first commit.
  useEffect(
    () =>
      store.subscribe(state => {
        if (state.screen !== 'game' || state.sessionRevision === sessionRevision || !revealedRef.current) return;
        try {
          const still = viewRef.current?.captureStill?.();
          if (still) onTransitionCover({ still });
        } catch {
          // A missing still only means a plain cover; the transition proceeds.
        }
      }),
    [store, sessionRevision, onTransitionCover]
  );
  const onDismissTravel = useMemo(
    () =>
      createTravelDismissIntent(
        store,
        travel,
        sessionRevision,
        () => travelLifecycle.getSnapshot().travel,
        travelLifecycle.isArriving,
        travelLifecycle.dismiss
      ),
    [travel, store, sessionRevision, travelLifecycle]
  );
  const localRouteObjects = useMemo(
    () => (overviewWorld ? selectLocalRouteObjects(overviewWorld, gameModule.rules) : null),
    [overviewWorld, gameModule]
  );
  const localPlanetId = overviewWorld?.entities.find(entity => entity.kind === 'planet')?.id;
  useEffect(() => setSpatialHint(''), [localPlanetId]);
  const localRouteIntents = useMemo(
    () =>
      createLocalRouteIntents(
        store,
        sessionRevision,
        travelLifecycle.depart,
        () => !inputAvailableRef.current || travelLifecycle.isBusy() || vesselPurchase.isBusy()
      ),
    [store, sessionRevision, localPlanetId, travelLifecycle, vesselPurchase]
  );
  const asteroidIntents = useMemo(
    () =>
      createAsteroidIntents(
        store,
        sessionRevision,
        () => !inputAvailableRef.current || travelLifecycle.isBusy() || vesselPurchase.isBusy()
      ),
    [store, sessionRevision, localPlanetId, travelLifecycle, vesselPurchase]
  );
  const routeIntents = useMemo(
    () =>
      createRouteIntents(
        store,
        route,
        sessionRevision,
        () => travelLifecycle.isBusy() || vesselPurchase.isBusy(),
        travelLifecycle.depart
      ),
    [store, route, sessionRevision, travelLifecycle, vesselPurchase]
  );
  const onPurchaseVessel = useCallback<ReturnType<typeof createVesselPurchaseLifecycle>['purchase']>(
    intent => {
      if (!travelLifecycle.isBusy()) vesselPurchase.purchase(intent);
    },
    [travelLifecycle, vesselPurchase]
  );
  useEffect(() => {
    travelLifecycle.activate();
    vesselPurchase.activate();
    const keyboard = createKeyboardControls();
    let keyboardReleased = false;
    const releaseKeyboard = () => {
      if (keyboardReleased) return;
      keyboardReleased = true;
      keyboard.dispose();
    };
    keyboardRef.current = keyboard;
    const simulation = createBrowserSimulationLifecycle({
      framesPerSecond: gameModule.definition.framesPerSecond,
      update: () => {
        // A hidden scene renders but never advances: no idle ticks before reveal.
        // The departure artwork does not pause the system: only a committed
        // arrival/report or a vessel replacement owns the world exclusively.
        if (
          store.getState().world?.status !== 'active' ||
          !revealedRef.current ||
          travelLifecycle.pausesWorld() ||
          vesselPurchase.pausesWorld()
        )
          return;
        const steerable =
          inputAvailableRef.current && viewRef.current && !travelLifecycle.isDeparting() && !vesselPurchase.isBusy();
        const sampled = steerable ? combinePlayerControls(keyboard.sample(), touch.sample()) : IDLE_PLAYER_CONTROLS;
        const controls =
          Presentation.sampleControls?.(sampled, {
            sessionRevision: store.getState().sessionRevision,
            vesselRevision: vesselPurchase.getSnapshot().playerVesselRevision,
          }) ?? sampled;
        store.getState().advanceWorld(controls);
      },
      render: alpha => {
        const view = viewRef.current;
        if (!view) return;
        view.render(alpha, {
          worldFrozen:
            store.getState().world?.status !== 'active' ||
            !revealedRef.current ||
            travelLifecycle.pausesWorld() ||
            vesselPurchase.pausesWorld(),
        });
        // A completed frame of the attached view is one of the two reveal facts.
        if (!revealedRef.current) revealGate.reportFirstFrame();
      },
      onError: error => {
        if (!revealedRef.current) revealGate.reportFailure(error);
        releaseKeyboard();
        travelLifecycle.dispose();
        vesselPurchase.dispose();
        // Re-enter React rendering so the existing boundary disposes the whole
        // scene and exposes save/menu recovery for asynchronous frame failures.
        setFrameFailure({ error });
      },
      resetPresentation: () => {
        keyboard.reset();
        touch.reset();
        viewRef.current?.reset();
      },
    });
    // Window listeners bypass DOM inertness. End flight ownership immediately
    // and intercept module window handlers while the dead scene remains visible.
    const blockHeldInput = (event: Event) => {
      if (store.getState().world?.status === 'player-destroyed') event.stopImmediatePropagation();
    };
    const inputTarget = typeof window === 'undefined' ? null : window;
    inputTarget?.addEventListener?.('keydown', blockHeldInput, true);
    inputTarget?.addEventListener?.('keyup', blockHeldInput, true);
    const releaseOnDeath = store.subscribe(state => {
      if (state.world?.status !== 'player-destroyed') return;
      releaseKeyboard();
      touch.reset();
      if (travelLifecycle.isDeparting()) travelLifecycle.dispose();
      viewRef.current?.setPlayerVisible?.(true);
    });
    simulation.start();
    let disposed = false;
    return () => {
      if (disposed) return;
      disposed = true;
      travelLifecycle.dispose();
      vesselPurchase.dispose();
      scenes.cancel();
      releaseOnDeath();
      inputTarget?.removeEventListener?.('keydown', blockHeldInput, true);
      inputTarget?.removeEventListener?.('keyup', blockHeldInput, true);
      simulation.stop();
      releaseKeyboard();
      keyboardRef.current = null;
    };
  }, [store, gameModule, travelLifecycle, vesselPurchase, sessionRevision, scenes, revealGate, touch]);

  if (frameFailure) throw frameFailure.error;
  if (!hud || !repair) return null;
  const runFleetCommand = (command: () => boolean): boolean => {
    const state = store.getState();
    if (
      !inputAvailableRef.current ||
      travelLifecycle.isBusy() ||
      vesselPurchase.isBusy() ||
      state.sessionRevision !== sessionRevision ||
      !state.world ||
      selectPlayerEntity(state.world).location.systemId !== hud.systemId
    )
      return false;
    return command();
  };
  // Fire buttons appear only for channels holding a weapon. Without the
  // equipment capability the single primary weapon is the only channel.
  const armedChannels = equipment
    ? equipment.channels.map(channel => channel.weaponDefinitionId !== null)
    : [hud.weaponDefinitionId !== null];
  const touchControls = Presentation.touchControls === 'player-controls' && (
    <TouchControls
      layout={createPlayerTouchLayout(touch, armedChannels)}
      visible={
        overviewWorld?.status === 'active' &&
        presentationInput &&
        revealed &&
        travelPhase === 'ready' &&
        !vesselPurchaseView.busy
      }
      gauge={selectPlayerSpeedGauge(hud, gameModule.definition)}
    />
  );
  const viewport = (
    <GameViewport
      key={`${viewKey}:${hud.playerDefinitionId}:${vesselPurchaseView.viewRevision}`}
      store={spatialSource}
      definition={gameModule.definition}
      onSelectTarget={onSelectTarget}
      onViewReady={onViewReady}
      onViewError={onViewError}
      scenes={scenes}
      onActivate={onWorldActivate}
      onReleaseLocalObject={gameModule.rules.localRoutes ? localRouteIntents.onReleaseObject : undefined}
      onReleaseAsteroid={gameModule.rules.asteroids ? asteroidIntents.onRelease : undefined}
      onHint={setSpatialHint}
      publishPresentedFrame={presentedFrames.publish}
    />
  );
  const sliceTools = (
    <p className="control-hint">
      Arrow keys: steer and change speed. Comma/period: zoom out/in. When equipped, Space, Z and X fire equipped slots
      1, 2 and 3 at eligible targets. Open the map to select a destination and view its travel estimate.
    </p>
  );
  const presentation = (
    <Presentation
      key={viewKey}
      {...(gameModule.rules.selectFireTarget && overviewWorld
        ? { targeting: selectFireTargetContext(overviewWorld, gameModule.definition.systems) }
        : {})}
      definition={presentationDefinition}
      identity={identity}
      hud={hud}
      target={target}
      standing={standing}
      progression={progression}
      communication={communication}
      onPlayCommunicationCue={onPlayCommunicationCue}
      onClearTarget={onClearTarget}
      planetContact={planetContact}
      selectedContact={selectedContact}
      worldActivation={travelPhase === 'ready' ? worldActivation : null}
      spatialOverview={spatialOverview}
      localRouteObjects={localRouteObjects}
      onHailLocalStation={gameModule.rules.localRoutes ? localRouteIntents.onHailStation : undefined}
      spatialHint={presentationInput && revealed && travelPhase === 'ready' ? spatialHint : ''}
      presentedFrameSource={presentedFrames.source}
      actorDeathSource={actorDeathSource}
      worldPublicationSource={worldPublicationSource}
      playerVesselRevision={vesselPurchaseView.playerVesselRevision}
      fleetAcquisitionRevision={vesselPurchaseView.fleetAcquisitionRevision}
      repair={repair}
      playerSpatial={playerSpatial}
      onBeginRepair={onBeginRepair}
      onCancelRepair={onCancelRepair}
      purchase={purchase}
      onPurchaseCargo={onPurchaseCargo}
      cargoHold={cargoHold}
      commodityMarket={commodityMarket}
      missions={missions}
      onAcceptContract={ref =>
        inputAvailableRef.current &&
        !vesselPurchase.isBusy() &&
        !travelLifecycle.isBusy() &&
        missionIntents.acceptContract(ref)
      }
      onNegotiateContract={ref =>
        inputAvailableRef.current &&
        !vesselPurchase.isBusy() &&
        !travelLifecycle.isBusy() &&
        missionIntents.negotiateContract(ref)
      }
      onTransportToSurface={() =>
        inputAvailableRef.current &&
        !vesselPurchase.isBusy() &&
        !travelLifecycle.isBusy() &&
        missionIntents.transportToSurface(vesselPurchase.transport)
      }
      onCargoTrade={intent => {
        if (!inputAvailableRef.current || vesselPurchase.isBusy() || travelLifecycle.isBusy()) return 'unavailable';
        return onCargoTrade(intent);
      }}
      onRequestStandDown={entityId => {
        if (!inputAvailableRef.current || vesselPurchase.isBusy() || travelLifecycle.isBusy()) return 'unavailable';
        return onRequestStandDown(entityId);
      }}
      onDiscardCargo={intent => {
        if (!inputAvailableRef.current || vesselPurchase.isBusy() || travelLifecycle.isBusy()) return null;
        return onDiscardCargo(intent);
      }}
      resourceSales={resourceSales}
      {...(gameModule.rules.power
        ? {
            powerAllocation,
            onSetPowerAllocation: intent => {
              if (!inputAvailableRef.current || vesselPurchase.isBusy() || travelLifecycle.isBusy()) return false;
              return onSetPowerAllocation(intent);
            },
          }
        : {})}
      {...(gameModule.rules.resolveTextCommand
        ? {
            onSubmitTextCommand: intent => {
              const state = store.getState();
              if (
                !inputAvailableRef.current ||
                vesselPurchase.isBusy() ||
                travelLifecycle.isBusy() ||
                state.sessionRevision !== sessionRevision ||
                !state.world ||
                selectPlayerEntity(state.world).location.systemId !== hud.systemId
              )
                return false;
              return state.submitTextCommand(intent);
            },
          }
        : {})}
      onPurchaseResource={
        gameModule.rules.quoteResourcePurchase
          ? intent => {
              const state = store.getState();
              if (
                !inputAvailableRef.current ||
                vesselPurchase.isBusy() ||
                travelLifecycle.isBusy() ||
                state.sessionRevision !== sessionRevision ||
                !state.world ||
                selectPlayerEntity(state.world).location.systemId !== hud.systemId
              )
                return null;
              return state.purchaseResource(intent);
            }
          : undefined
      }
      onSellResource={intent => {
        const state = store.getState();
        if (
          !inputAvailableRef.current ||
          vesselPurchase.isBusy() ||
          travelLifecycle.isBusy() ||
          state.sessionRevision !== sessionRevision ||
          !state.world ||
          selectPlayerEntity(state.world).location.systemId !== hud.systemId
        )
          return false;
        return state.sellResource(intent);
      }}
      {...(construction
        ? {
            construction,
            onPurchasePlan: (intent: PlanPurchaseIntent) =>
              inputAvailableRef.current &&
              !vesselPurchase.isBusy() &&
              travelPhase === 'ready' &&
              store.getState().purchasePlan(intent),
            onDeletePlan: (intent: DeletePlanIntent) =>
              inputAvailableRef.current &&
              !vesselPurchase.isBusy() &&
              travelPhase === 'ready' &&
              store.getState().deletePlan(intent),
            onStartConstruction: (intent: StartConstructionIntent) =>
              inputAvailableRef.current &&
              !vesselPurchase.isBusy() &&
              travelPhase === 'ready' &&
              store.getState().startConstruction(intent),
          }
        : {})}
      equipment={equipment}
      onEquipmentCommand={intent => {
        if (inputAvailableRef.current && !vesselPurchase.isBusy() && travelPhase === 'ready')
          store.getState().equipmentCommand(intent);
      }}
      vesselOffers={vesselOffers}
      fleet={fleetView}
      {...(gameModule.rules.fleet?.management
        ? {
            fleetManagement,
            onManageFleet: intent =>
              intent != null &&
              fleetManagement?.stationEntityIds.includes(intent.stationEntityId) === true &&
              runFleetCommand(() => store.getState().manageFleet(intent)),
          }
        : {})}
      onSelectTarget={onSelectTarget}
      onIssueFleetOrder={intent => runFleetCommand(() => store.getState().issueFleetOrder(intent))}
      onSetFleetMission={intent => runFleetCommand(() => store.getState().setFleetMission(intent))}
      onLaunchStowedFleet={intent => runFleetCommand(() => store.getState().launchStowedFleet(intent))}
      onRecallFleet={intent => runFleetCommand(() => store.getState().recallFleet(intent))}
      onPublishFleetNotice={message => runFleetCommand(() => store.getState().publishFleetNotice(message))}
      fleetBusy={vesselPurchaseView.fleetBusy}
      fleetMessage={vesselPurchaseView.fleetMessage}
      onAcquireFleetShip={intent => {
        if (inputAvailableRef.current && !travelLifecycle.isBusy()) vesselPurchase.acquireFleet(intent);
      }}
      onReleaseFleetShip={intent => {
        if (!inputAvailableRef.current || travelLifecycle.isBusy() || vesselPurchase.isBusy()) return false;
        return store.getState().releaseFleetShip(intent);
      }}
      vesselPurchaseBusy={vesselPurchaseView.busy}
      vesselPurchaseError={vesselPurchaseView.error}
      onPurchaseVessel={onPurchaseVessel}
      route={route}
      routePhase={travelPhase}
      routeError={travelError}
      routeErrorKind={routeErrorKind}
      routeErrorRevision={routeErrorRevision}
      travel={travel}
      onDismissTravel={onDismissTravel}
      onSelectDestination={routeIntents.onSelectDestination}
      onDepart={routeIntents.onDepart}
      onDepartTo={routeIntents.onDepartTo}
      viewport={viewport}
      sound={moduleSound.player}
      audioTools={audioTools}
      sliceTools={sliceTools}
      saveTools={saveTools}
      onReturnToMenu={returnToMenu}
      onInputAvailabilityChange={onInputAvailabilityChange}
      revealed={revealed}
      onPresentationReadyChange={onPresentationReadyChange}
    />
  );
  // Terminal worlds no longer offer contacts, repairs or minimap membership.
  // Retain the last complete presentation while its scene is held, changing
  // only the final HUD facts that let the module draw its player death effect.
  if (overviewWorld?.status === 'active') lastPresentation.current = presentation;
  const shownPresentation =
    overviewWorld?.status === 'player-destroyed' && lastPresentation.current
      ? cloneElement(lastPresentation.current, {
          hud,
          saveTools,
          playerSpatial,
          travel: null,
          routePhase: 'ready',
        })
      : presentation;
  // The overlay portals to the page body, so its place in this tree does not
  // move it on screen; it stays out of the viewport slot that presentations own.
  return (
    <>
      {touchControls}
      {shownPresentation}
    </>
  );
}
