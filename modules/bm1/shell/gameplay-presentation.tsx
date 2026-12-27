/** Source-qualified persistent BM1 frame. Host viewport/commands remain owned
 * by the engine; this module owns authored ink, click routing and HUD navigation.
 * Browser save/menu facilities stay in a collapsed surface outside the stage. */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { eventHasUiInputOwner } from '@engine/platform/keyboard/ui-input-ownership';
import { devFreeze } from '@engine/simulation/dev-checks';
import { inBoardingBeamRange } from '../features/boarding/boarding-rules';
import { createCheatController } from '../features/cheats/ui/cheat-controller';
import type { AutoTargetSession } from '../features/combat/auto-target-session';
import { createCommunicationController } from '../features/communication/ui/communication-controller';
import {
  constructionDestinationNames,
  initialConstructionDestination,
  isConstructionDestinationHidden,
  isWormholeGenerator,
  proposeStationName,
} from '../features/construction/construction-rules';
import {
  createConstructionController,
  incompleteStationReport,
  presentConstructionNotice,
} from '../features/construction/ui/construction-controller';
import { ConstructionHud } from '../features/construction/ui/construction-hud';
import { canHailPlanet } from '../features/contact/ui/contact-eligibility';
import { EquipmentHud } from '../features/equipment/ui/equipment-hud';
import type { FleetCommand } from '../features/fleet/fleet-order-rules';
import { FleetArtwork } from '../features/fleet/ui/fleet-artwork';
import { dispatchFleetCommand, dispatchFleetControl } from '../features/fleet/ui/fleet-commands';
import { fleetReadModel } from '../features/fleet/ui/fleet-read-model';
import { createFleetSelection } from '../features/fleet/ui/fleet-selection';
import { createFleetManagementController } from '../features/fleet/ui/management/fleet-management-controller';
import type { CargoPodEffects } from '../features/trade/ui/cargo-pod-effects';
import { getTravelRestriction } from '../features/travel/travel-restrictions';
import { TRAVEL_DEPARTURE_DURATION_MS } from '../features/travel/ui/departure-policy';
import { createMapController } from '../features/travel/ui/map/map-controller';
import { withPlayerGovernmentName } from '../world/government-names';
import { useArtwork } from './artwork/use-artwork';
import {
  combinedReadiness,
  tacticalModelAssets,
  useHudArtwork,
  useLocalPreparation,
} from './artwork/use-gameplay-artwork';
import { DeferredPanel, type PanelBusyChange } from './deferred-panel';
import { hasUnsupportedSourceGlyph } from './entry/editable-source-input';
import { HudArtwork } from './hud/hud-artwork';
import { hudContent } from './hud/hud-content';
import { createHudController, visibleHudInventory } from './hud/hud-controller';
import { HudFrameClock } from './hud/hud-frame-clock';
import { layoutHudText } from './hud/hud-glyphs';
import { createHudReadModel } from './hud/hud-read-model';
import { createIdentityReadModel } from './hud/identity-read-model';
import { localPrestigeText } from './hud/standing-read-model';
import { createStatusReadModel, fleetStatisticsCount } from './hud/status-read-model';
import {
  cheatPanel,
  communicationPanel,
  constructionPanel,
  contactPanel,
  fleetManagementPanel,
  navigationPanels,
  repairPanel,
} from './panel-loaders';
import type { GameplayPresentationProps } from './presentation-contract';
import { ActorExplosion } from './tactical/actor-explosion';
import { isTacticalDeselectKey } from './tactical/tactical-controller';
import { TacticalPresentation } from './tactical/tactical-presentation';
import { createTacticalReadModel } from './tactical/tactical-read-model';
import { cycleTarget } from './tactical/target-cycle';
import { isDeselectClick } from './tactical/target-pointer';
import { PlayerDeathExplosion } from './terminal/player-death-explosion';
import { explosionFiles, useTerminalArtwork } from './terminal/terminal-artwork';
import { DEATH_DURATION_MS } from './terminal/terminal-content';
import { createTransportInput, fleetInputCode, panelInputCode } from './transport-input';
import { createLocalRouteAudio } from './viewport/local-route-audio';
import { useFullscreen } from './viewport/use-fullscreen';
import { ViewportPresentation } from './viewport/viewport-presentation';
import './audio-settings.css';
import './hud/hud.css';
import type { SessionActivationAudio } from '../features/audio/session-activation-audio';
import { soundContent, type SoundId } from '../features/audio/sound-content';
import { createSoundSession } from '../features/audio/sound-session';

export { TerminalPresentation } from './terminal/terminal-presentation';

const planeIds = {
  default: 'UI-09',
  cargo: 'UI-11',
  statistics: 'UI-12',
  power: 'UI-13',
  fleet: 'UI-14',
} as const;

/** Presents authenticated HUD ink over the stable host-owned spatial slot.
 * Owns/disposes only artwork leases, presentation clocks and navigation
 * listeners. It gates host flight input until ink and live glyphs are ready;
 * failure leaves the viewport and explicit browser recovery controls mounted.
 *
 * Preparation: the HUD and every local interaction of the current system are
 * prepared before the host reveals the scene (onPresentationReadyChange), and
 * the destination's set is prepared during the departure hold. While the host
 * keeps the scene hidden (revealed=false) no listener, clock or report runs. */
export function GameplayPresentation({
  definition: contentDefinition,
  sound,
  worldPublicationSource,
  playerVesselRevision = 0,
  fleetAcquisitionRevision = 0,
  identity,
  hud,
  standing,
  progression = null,
  missions = null,
  onAcceptContract,
  onNegotiateContract,
  onTransportToSurface,
  onSubmitTextCommand,
  construction = null,
  onPurchasePlan,
  onDeletePlan,
  onStartConstruction,
  target,
  planetContact,
  selectedContact,
  communication,
  onPlayCommunicationCue,
  repair,
  playerSpatial,
  purchase,
  route,
  routePhase,
  routeError,
  routeErrorRevision,
  routeErrorKind,
  travel,
  onDismissTravel,
  equipment = null,
  onEquipmentCommand,
  vesselOffers,
  vesselPurchaseBusy,
  vesselPurchaseError,
  onPurchaseVessel,
  fleet = null,
  fleetBusy,
  fleetMessage,
  onAcquireFleetShip,
  onReleaseFleetShip,
  onIssueFleetOrder,
  onSetFleetMission,
  onLaunchStowedFleet,
  onRecallFleet,
  fleetManagement = null,
  onManageFleet,
  onSelectTarget,
  onDepartTo,
  onPurchaseCargo,
  onBeginRepair,
  onCancelRepair,
  onClearTarget,
  viewport,
  saveTools,
  audioTools,
  onReturnToMenu,
  worldActivation: pointerActivation,
  spatialOverview,
  localRouteObjects,
  onHailLocalStation,
  spatialHint = '',
  presentedFrameSource,
  actorDeathSource,
  onInputAvailabilityChange,
  revealed,
  onPresentationReadyChange,
  cargoHold = null,
  commodityMarket = null,
  onCargoTrade,
  onRequestStandDown,
  onDiscardCargo,
  powerAllocation,
  onSetPowerAllocation,
  cargoPods,
  reports,
  autoTargetSession,
  onAutoTarget,
  activationAudio,
  resourceSales = null,
  onSellResource,
  onPurchaseResource,
}: GameplayPresentationProps & {
  readonly cargoPods?: CargoPodEffects;
  readonly reports?: { readonly scan: string; readonly diplomacy: string };
  readonly autoTargetSession?: AutoTargetSession;
  readonly onAutoTarget?: () => boolean;
  readonly activationAudio?: SessionActivationAudio;
}) {
  if (!playerSpatial) throw new Error('BM1 requires the selected actor projection.');
  // A Shift-click on the selected contact only clears the target. Contact,
  // sound and attachment handling below see just the clicks that select or hail.
  const deselectClick = pointerActivation && isDeselectClick(pointerActivation) ? pointerActivation : null;
  const worldActivation = deselectClick ? null : pointerActivation;
  const observedDeselectClick = useRef(deselectClick?.sequence ?? null);
  useEffect(() => {
    if (!deselectClick || observedDeselectClick.current === deselectClick.sequence) return;
    observedDeselectClick.current = deselectClick.sequence;
    onClearTarget();
  }, [deselectClick, onClearTarget]);
  // Every panel below reads government names from this one presented table.
  const definition = useMemo(
    () => withPlayerGovernmentName(contentDefinition, identity),
    [contentDefinition, identity]
  );
  const controller = useMemo(createHudController, []);
  const soundEnabled = useRef(revealed);
  soundEnabled.current = revealed;
  const soundSession = useRef<ReturnType<typeof createSoundSession> | null>(null);
  const playSound = useCallback((id: SoundId) => soundSession.current?.play(id), []);
  useEffect(() => {
    const session = createSoundSession(
      worldPublicationSource,
      sound,
      contentDefinition.viewport,
      () => soundEnabled.current
    );
    soundSession.current = session;
    return () => {
      session.dispose();
      if (soundSession.current === session) soundSession.current = null;
    };
  }, [worldPublicationSource, sound, contentDefinition.viewport]);
  useEffect(
    () =>
      worldPublicationSource && activationAudio ? activationAudio.observe(worldPublicationSource, sound) : undefined,
    [worldPublicationSource, activationAudio, sound]
  );
  const preloaded = useRef(false);
  useEffect(() => {
    if (!revealed) return;
    if (!preloaded.current) {
      preloaded.current = true;
      sound.preload(
        soundContent.sounds.filter(row => row.kind === 'effect' && row.status === 'available').map(row => row.id)
      );
    }
    let active = true;
    queueMicrotask(() => {
      if (active && worldPublicationSource) activationAudio?.reveal(worldPublicationSource, sound);
    });
    return () => {
      active = false;
    };
  }, [revealed, sound, activationAudio, worldPublicationSource]);
  const observedReplacement = useRef(playerVesselRevision + fleetAcquisitionRevision);
  useEffect(() => {
    const revision = playerVesselRevision + fleetAcquisitionRevision;
    if (revision > observedReplacement.current && revealed) playSound('shiplaunch');
    observedReplacement.current = revision;
  }, [playerVesselRevision, fleetAcquisitionRevision, revealed, playSound]);
  const selectionSound = useRef(worldActivation?.sequence ?? null);
  useEffect(() => {
    if (!worldActivation || selectionSound.current === worldActivation.sequence) return;
    selectionSound.current = worldActivation.sequence;
    if (worldActivation.kind === 'planet') return;
    // Clicking an already-selected ship or station hails it, and the source
    // starts the hail sound on that click whatever the hail's outcome; the H key
    // reaches the same hail silently. A first click selects with comp1, which
    // the world observer plays when a publication source exists.
    if (worldActivation.selectedBefore) {
      playSound('comm');
      return;
    }
    if (!worldPublicationSource) playSound('comp1');
  }, [worldActivation, worldPublicationSource, playSound]);
  const hudIntents = useMemo(
    () => ({
      ...controller,
      activate: (action: Parameters<typeof controller.activate>[0]) => {
        const closed = controller.getSnapshot().menu === 0;
        const accepted = controller.activate(action);
        if (accepted && action === 'rollover' && closed) playSound('comp2');
        return accepted;
      },
      rollOut: (x: number, y: number) => {
        const accepted = controller.rollOut(x, y);
        if (accepted) playSound('comp1');
        return accepted;
      },
    }),
    [controller, playSound]
  );
  useEffect(() => {
    if (hud.hull === 0) controller.dismiss();
  }, [hud.hull, controller]);
  useEffect(() => {
    if (travel) cargoPods?.clear();
  }, [travel, cargoPods]);
  const [localRouteAudio] = useState(() =>
    createLocalRouteAudio(localRouteObjects, planetContact?.id ?? null, sound.cue('wormholeopen'))
  );
  useEffect(() => {
    localRouteAudio.observe(localRouteObjects, planetContact?.id ?? null, revealed && !travel);
  }, [localRouteAudio, localRouteObjects, planetContact?.id, revealed, travel]);
  useEffect(() => () => localRouteAudio.dispose(), [localRouteAudio]);
  const lastSpatialHint = useRef('');
  useEffect(() => {
    if (spatialHint || (lastSpatialHint.current && controller.getSnapshot().hint === lastSpatialHint.current))
      controller.hint(spatialHint);
    lastSpatialHint.current = spatialHint;
  }, [spatialHint, controller]);
  const cheatController = useMemo(createCheatController, []);
  const cheatView = useSyncExternalStore(cheatController.subscribe, cheatController.getSnapshot);
  const openTextCommand = useRef<(() => boolean) | undefined>(undefined);
  const shortcutIntents = useRef({
    map: () => {},
    cargo: () => {},
    toggle: () => {},
    target: () => {},
    hail: () => {},
    cycle: () => {},
  });
  const textCommandsAvailable = onSubmitTextCommand !== undefined;
  const clearTargetIntent = useRef(onClearTarget);
  clearTargetIntent.current = onClearTarget;
  const fleetSelection = useMemo(createFleetSelection, []);
  const selection = useSyncExternalStore(fleetSelection.subscribe, fleetSelection.getSnapshot);
  const fleetIntent = useRef<(command: FleetCommand) => boolean>(() => false);
  const playerVessel = definition.content.entityDefinitions.find(
    entity => entity.id === hud.playerDefinitionId && entity.category === 'ship'
  );
  const fleetCommandContext = () => ({
    fleet,
    onIssueFleetOrder,
    onSetFleetMission,
    onLaunchStowedFleet,
    onRecallFleet,
    playerSize: playerVessel?.category === 'ship' ? playerVessel.sizeClass : 0,
    selectedIds: fleetSelection.getSnapshot().slots.filter((id): id is string => id !== null),
    hint: controller.hint,
    clearSelection: fleetSelection.clear,
  });
  fleetIntent.current = command => dispatchFleetCommand(fleetCommandContext(), command, 'keyboard');
  const fleetDisplay = fleetReadModel(
    fleet,
    selection.hoveredSlot === null ? null : (selection.slots[selection.hoveredSlot] ?? null),
    target,
    definition
  );
  useEffect(() => {
    fleetSelection.prune(fleet?.deployments.map(link => link.entityId) ?? []);
  }, [fleet, fleetSelection]);
  useEffect(() => {
    if (travel?.operationId) fleetSelection.clear();
  }, [travel?.operationId, fleetSelection]);
  const transportIntent = useRef(onTransportToSurface);
  const pendingBoardingCue = useRef(false);
  const pendingSurfaceCue = useRef(false);
  transportIntent.current = () => {
    playSound('comp2');
    // Capture range before the synchronous command can destroy/deselect its
    // target. Only presentation reads this latch; it never approves boarding.
    pendingBoardingCue.current =
      target?.kind === 'npc-ship' &&
      inBoardingBeamRange({ x: target.relativeX, y: target.relativeY }, { x: 0, y: 0 }, playerSpatial.zoom);
    pendingSurfaceCue.current = Boolean(planetContact && canHailPlanet(planetContact, playerSpatial, definition));
    const accepted = onTransportToSurface?.() ?? false;
    if (!accepted) {
      pendingBoardingCue.current = false;
      pendingSurfaceCue.current = false;
    }
    return accepted;
  };
  const transportInput = useMemo(
    () =>
      createTransportInput(
        () => transportIntent.current?.() ?? false,
        command => fleetIntent.current(command),
        () => openTextCommand.current?.() ?? false,
        {
          map: () => shortcutIntents.current.map(),
          cargo: () => shortcutIntents.current.cargo(),
          toggle: () => shortcutIntents.current.toggle(),
          target: () => shortcutIntents.current.target(),
          hail: () => shortcutIntents.current.hail(),
          cycle: () => shortcutIntents.current.cycle(),
        }
      ),
    []
  );
  const mapController = useMemo(createMapController, []);
  // Each host scene remount seeds its own historical observation baseline.
  const [communicationController] = useState(() => createCommunicationController(communication));
  const communicationView = useSyncExternalStore(
    communicationController.subscribe,
    communicationController.getSnapshot
  );
  const reportAttached = Boolean(communicationView.pending || communicationView.report);
  const constructionController = useMemo(createConstructionController, []);
  const fleetManagementController = useMemo(createFleetManagementController, []);
  const managementView = useSyncExternalStore(
    fleetManagementController.subscribe,
    fleetManagementController.getSnapshot
  );
  // Cosmetic names never consume the saved world random stream.
  const constructionNameSeed = useRef(Date.now() >>> 0);
  const constructionView = useSyncExternalStore(constructionController.subscribe, constructionController.getSnapshot);
  const observedConstructionNotice = useRef(hud.noticeSequence);
  const observedConstructionScan = useRef<number | null>(null);
  // Page1:25841:231–240 loadcomm owns ONE attachment. Reuse the existing
  // replacedByCommunication path that already tears down contact subpanels.
  const otherCommunicationAttached = reportAttached || cheatView.open || constructionView.draft !== null;
  const fleetManagementAttached = managementView.attachment !== null;
  const communicationAttached = otherCommunicationAttached || fleetManagementAttached;
  const closeFleetManagement = fleetManagementController.close;
  openTextCommand.current = onSubmitTextCommand
    ? () => {
        communicationController.close();
        constructionController.close();
        closeFleetManagement();
        cheatController.open();
        return true;
      }
    : undefined;
  const [mapOpen, setMapOpen] = useState(false);
  const view = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const tools = useRef<HTMLElement>(null);
  const gameFrame = useRef<HTMLElement>(null);
  const { fullscreen, fullscreenError, toggleFullscreen } = useFullscreen(gameFrame);
  const [panelsBusy, setPanelsBusy] = useState<Readonly<Record<string, boolean>>>({});
  const panelBusyChange: PanelBusyChange = useCallback((id, busy) => {
    setPanelsBusy(previous =>
      previous[id] === busy || (!busy && !(id in previous)) ? previous : { ...previous, [id]: busy }
    );
  }, []);
  const mapView = useSyncExternalStore(mapController.subscribe, mapController.getSnapshot);
  const [contactOverlay, setContactOverlay] = useState<HTMLDivElement | null>(null);
  const [contactOpen, setContactOpen] = useState(false);
  const [hailRequest, setHailRequest] = useState(0);
  const priorTravel = useRef(false);
  const observedSurfaceNotice = useRef(hud.noticeSequence);
  const transportCue = useMemo(() => sound.cue('beam'), [sound]);
  // Host report audio is bound to a saved outcome sequence; this transient
  // loadcomm opening uses the same comp3 asset with a scene-owned cue instead.
  const playLocalCommunicationCue = useCallback(() => playSound('comp3'), [playSound]);
  // Keep type-25 rollouts from erasing a notice already written by a replacement.
  const lastManagementHint = useRef('');
  const setManagementHint = useCallback(
    (hint: string) => {
      if (hint || (lastManagementHint.current && controller.getSnapshot().hint === lastManagementHint.current))
        controller.hint(hint);
      lastManagementHint.current = hint;
    },
    [controller]
  );
  const showScan = useCallback(
    (message: string) => {
      closeFleetManagement();
      communicationController.showScan(message);
      playSound('comp3');
    },
    [closeFleetManagement, communicationController, playSound]
  );
  const openMap = () => {
    if (hud.systemId > 50 || hud.repairing) return;
    communicationController.close();
    constructionController.close();
    cheatController.close();
    closeFleetManagement();
    controller.dismiss();
    mapController.open();
  };
  // A keyboard target change replaces the existing attachment, as the
  // original's selection routine removes it, before later shortcut branches can
  // open another one in this same frame.
  const replaceAttachmentForTarget = () => {
    communicationController.close();
    constructionController.close();
    cheatController.close();
    closeFleetManagement();
    mapController.close();
  };
  shortcutIntents.current = {
    map: openMap,
    cargo: () => controller.activate('cargo'),
    toggle: () => {
      if (autoTargetSession) controller.hint(autoTargetSession.toggle());
    },
    target: () => {
      if (!onAutoTarget?.()) return;
      replaceAttachmentForTarget();
    },
    cycle: () => {
      if (!onSelectTarget) return;
      // The original also runs its selection routine for the empty step past
      // the last contact, so clearing replaces the attachment too.
      const result = cycleTarget(spatialOverview ?? [], id => onSelectTarget(id) !== false);
      if (result !== 'unchanged') replaceAttachmentForTarget();
    },
    hail: () => {
      cheatController.close();
      setHailRequest(sequence => sequence + 1);
    },
  };
  useEffect(() => () => transportCue.stop(), [transportCue]);
  // Notice sequence is authoritative. Restoration seeds the baseline, so saved
  // delivery/away-team reports do not replay when a scene mounts. A refused
  // local route opens the same report without the Transport beam.
  useEffect(() => {
    if (
      !revealed ||
      vesselPurchaseBusy ||
      !['surface-mission', 'ship-boarded', 'local-route-refused'].includes(hud.noticeCode ?? '') ||
      !hud.noticeMessage ||
      observedSurfaceNotice.current === hud.noticeSequence
    )
      return;
    observedSurfaceNotice.current = hud.noticeSequence;
    showScan(hud.noticeMessage);
    if (hud.noticeCode === 'surface-mission' || pendingSurfaceCue.current || pendingBoardingCue.current)
      transportCue.play();
    pendingBoardingCue.current = false;
    pendingSurfaceCue.current = false;
  }, [revealed, vesselPurchaseBusy, hud.noticeCode, hud.noticeMessage, hud.noticeSequence, showScan, transportCue]);
  const contactOpenChange = useCallback(
    (open: boolean) => {
      setContactOpen(open);
      if (open) {
        mapController.close();
        cheatController.close();
      }
    },
    [mapController, cheatController]
  );
  const plane = hudContent.planes.find(plane => plane.id === planeIds[view.section])!;
  const displayed = useMemo(() => {
    try {
      const model = createHudReadModel(hud, definition, equipment, powerAllocation);
      const tactical = createTacticalReadModel(target, definition);
      const texts: Readonly<Record<string, string>> = {
        ...createIdentityReadModel(identity, hud.playerDefinitionId, definition),
        playerresources: model.resources,
        cargotext: model.cargo,
        cargo1:
          cargoHold?.positions
            .slice(0, 5)
            .map(pod => (pod.tons ? `${pod.tons} tons of ${pod.label}\n` : '\n'))
            .join('') ?? '',
        cargo2:
          cargoHold?.positions
            .slice(5, 10)
            .map(pod => (pod.tons ? `${pod.tons} tons of ${pod.label}\n` : '\n'))
            .join('') ?? '',
        localprestige: localPrestigeText(standing),
        // Government state owns system ownership and population. The fleet count
        // is the roster length, matching the nonzero myfleet total (Symbol-6-52531:72-78).
        ...createStatusReadModel(
          definition.progression,
          progression?.captain ?? null,
          progression?.systemStanding ?? [],
          0,
          fleetStatisticsCount(fleet),
          0
        ),
        // UI-14 offset44016 is a LOCAL receiver: rollout must expose an empty
        // field rather than resurrecting the global keyboard notice beneath it.
        infotext: view.section === 'fleet' ? view.hint : view.hint || hud.noticeMessage || '',
        selectedname: fleetDisplay.selectedname,
        selecteddesc: fleetDisplay.selecteddesc,
      };
      plane.fields.forEach(field => {
        if (
          ['playername', 'playership'].includes(field.variable) &&
          hasUnsupportedSourceGlyph(texts[field.variable] ?? '')
        )
          return;
        layoutHudText(field, texts[field.variable] ?? '');
      });
      return { model, tactical, texts, error: null };
    } catch (error) {
      return {
        model: null,
        tactical: null,
        texts: {},
        error: error instanceof Error && error.message ? error.message : 'HUD content is unavailable',
      };
    }
  }, [
    hud,
    standing,
    progression,
    identity,
    target,
    definition,
    plane,
    view.hint,
    view.section,
    equipment,
    powerAllocation,
    cargoHold,
    fleet,
    fleetDisplay.selectedname,
    fleetDisplay.selecteddesc,
  ]);
  const hudArtwork = useHudArtwork({ equipment, weaponDefinitionId: hud.weaponDefinitionId });
  const npcDefinitionIds = (spatialOverview ?? []).flatMap(entity =>
    entity.kind === 'npc-ship' && entity.definitionId ? [entity.definitionId] : []
  );
  const local = useLocalPreparation({
    definition,
    systemId: hud.systemId,
    playerDefinitionId: hud.playerDefinitionId,
    npcDefinitionIds,
    equipment,
    fleet,
  });
  // Prepare the destination during the existing departure hold, so arrival
  // remounts onto already decoded art. Its NPCs are unknown until arrival.
  useLocalPreparation(
    travel && travel.destinationSystemId !== hud.systemId
      ? {
          definition,
          systemId: travel.destinationSystemId,
          playerDefinitionId: hud.playerDefinitionId,
          npcDefinitionIds: [],
          equipment,
        }
      : null
  );
  const tacticalArtwork = useArtwork(tacticalModelAssets(displayed.tactical), displayed.tactical !== null);
  const terminalArtwork = useTerminalArtwork(explosionFiles);
  const ready = combinedReadiness(hudArtwork.ready, terminalArtwork.ready);
  const retry = () => {
    hudArtwork.retry();
    local.retry();
  };
  const available = ready === 'ready' && !displayed.error;
  const inputAvailable = available && hud.hull > 0 && revealed && !Object.values(panelsBusy).some(Boolean);
  // The host reveals only a complete first view: HUD plus every local
  // interaction. Content errors count as failure so the host offers recovery.
  const presentationReadiness = displayed.error ? 'failed' : combinedReadiness(ready, local.ready);
  useEffect(() => {
    onPresentationReadyChange(presentationReadiness === 'loading' ? 'pending' : presentationReadiness);
  }, [presentationReadiness, onPresentationReadyChange]);

  useEffect(() => {
    communicationController.observe(communication, available && revealed && !travel);
  }, [communicationController, communication, available, revealed, travel]);
  useEffect(() => {
    if (!revealed || !hud.noticeMessage || observedConstructionNotice.current === hud.noticeSequence) return;
    observedConstructionNotice.current = hud.noticeSequence;
    presentConstructionNotice(
      hud.noticeCode ?? '',
      hud.noticeMessage,
      constructionController,
      controller.hint,
      showScan
    );
  }, [revealed, hud.noticeSequence, hud.noticeCode, hud.noticeMessage, controller, constructionController, showScan]);
  useEffect(() => {
    if (!worldActivation || observedConstructionScan.current === worldActivation.sequence) return;
    observedConstructionScan.current = worldActivation.sequence;
    const site = construction?.sites.find(site => site.entityId === worldActivation.id);
    if (!site) return;
    const structure = definition.content.entityDefinitions.find(entity => entity.id === site.structureDefinitionId);
    if (!structure) return;
    constructionController.close();
    cheatController.close();
    showScan(incompleteStationReport(structure.name, site.remainingDays));
  }, [worldActivation, construction, definition, constructionController, cheatController, showScan]);
  useEffect(() => {
    fleetManagementController.reconcile(fleetManagement);
  }, [fleetManagementController, fleetManagement]);
  useEffect(() => {
    if (travel || reportAttached) closeFleetManagement();
  }, [travel, reportAttached, closeFleetManagement]);
  useEffect(() => {
    if (travel || reportAttached) constructionController.close();
  }, [travel, reportAttached, constructionController]);
  useEffect(() => {
    if (reportAttached) cheatController.close();
  }, [reportAttached, communicationView.report, cheatController]);
  useEffect(() => {
    // Pointer hail replaces the same slot. Contact consumes the activation on
    // the next render after the cheat attachment releases availability.
    if (!worldActivation) return;
    cheatController.close();
    constructionController.close();
  }, [worldActivation, cheatController, constructionController]);
  useEffect(() => {
    if (!communicationAttached) return;
    mapController.close();
    controller.dismiss();
  }, [communicationAttached, mapController, controller]);
  useEffect(() => {
    onInputAvailabilityChange(inputAvailable);
    return () => onInputAvailabilityChange(false);
  }, [inputAvailable, onInputAvailabilityChange]);

  // One authored HUD frame; HudFrameClock below schedules it at 13 Hz.
  const advanceHudFrame = useCallback(() => {
    controller.advance();
    if (inputAvailable) transportInput.advance();
  }, [controller, inputAvailable, transportInput]);
  useEffect(() => {
    if (!inputAvailable || travel) return;
    const clear = () => {
      controller.releaseKeys();
      transportInput.release();
    };
    const visibility = () => {
      if (document.visibilityState !== 'visible') clear();
    };
    const down = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      // Control itself is the original's held target-cycling key, and its own
      // keydown reports ctrlKey. Every other key pressed with Control stays a
      // browser shortcut. On Windows, AltGr also sends a Control press, as it
      // did for the original Flash key test.
      const control = key === 'control';
      if (event.defaultPrevented || (event.ctrlKey && !control) || event.altKey || event.metaKey) return;
      const insideManagement = event
        .composedPath()
        .some(target => (target as Element | null)?.closest?.('[data-fleet-management-type]'));
      if (eventHasUiInputOwner(event) && !insideManagement) return;
      if (fleetManagementAttached && key === 'q') {
        event.preventDefault();
        return;
      }
      // Management controls allow H to replace the attachment. Other flight
      // and HUD shortcuts still belong to the stage.
      if (insideManagement && key !== 'h') return;
      // Control is left to the browser: preventing it would block nothing the
      // game needs and would not stop the browser's own Control shortcuts.
      if (control) {
        transportInput.key(17, true);
        return;
      }
      const fleetCode = fleet?.ordersAvailable ? fleetInputCode(event.code) : null;
      // Menu shortcuts share one frame-sampled source latch.
      if (key === 'h' && fleetManagementAttached && event.repeat) {
        event.preventDefault();
        return;
      }
      const shortcutCode =
        panelInputCode(event) ??
        (key === 't' ? 84 : key === 'h' ? 72 : key === 'f8' && textCommandsAvailable ? 119 : fleetCode);
      if (shortcutCode !== null) {
        event.preventDefault();
        transportInput.key(shortcutCode, true);
        return;
      }
      if ((contactOpen || mapOpen || communicationAttached) && key === 'q') return;
      if (isTacticalDeselectKey(event)) {
        event.preventDefault();
        clearTargetIntent.current();
        return;
      }
      if (key !== 'p' && key !== 'q') return;
      event.preventDefault();
      controller.key(key, true);
    };
    const up = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (key === 'p' || key === 'q') controller.key(key, false);
      if (key === 'control') transportInput.key(17, false);
      if (key === 't') transportInput.key(84, false);
      if (key === 'f8') transportInput.key(119, false);
      if (key === 'h') transportInput.key(72, false);
      const panelCode = panelInputCode(event);
      if (panelCode !== null) transportInput.key(panelCode, false);
      const code = fleetInputCode(event.code);
      if (code !== null) transportInput.key(code, false);
    };
    const blurTarget = () => {
      controller.releaseKeys();
      transportInput.releaseHeld();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', clear);
    document.addEventListener('visibilitychange', visibility);
    document.addEventListener('focusin', blurTarget);
    return () => {
      controller.releaseKeys();
      transportInput.releaseHeld();
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', clear);
      document.removeEventListener('visibilitychange', visibility);
      document.removeEventListener('focusin', blurTarget);
    };
  }, [
    inputAvailable,
    travel,
    contactOpen,
    mapOpen,
    communicationAttached,
    fleetManagementAttached,
    controller,
    transportInput,
    fleet?.ordersAvailable,
    textCommandsAvailable,
    cheatController,
  ]);
  useEffect(() => {
    if (view.toolsOpen) tools.current?.focus();
  }, [view.toolsOpen]);
  const travelOperationId = travel?.operationId;
  useEffect(() => {
    const travelling = travelOperationId !== undefined;
    if (travelling) {
      controller.dismiss();
      mapController.close();
      cheatController.close();
    }
    // A failed preload/view restores the original source world and map retry
    // surface. A successful summary dismissal leaves the navigation closed.
    if (
      !travelling &&
      hud.systemId <= 50 &&
      routeError &&
      (priorTravel.current || routeErrorKind === 'view' || routeErrorKind === 'assets')
    ) {
      closeFleetManagement();
      mapController.open();
    }
    priorTravel.current = travelling;
  }, [
    travelOperationId,
    routeError,
    routeErrorKind,
    controller,
    mapController,
    cheatController,
    closeFleetManagement,
    hud.systemId,
  ]);

  return (
    <main ref={gameFrame} className="bm1-gameplay" aria-label="Broken Mirror game">
      <div
        className="bm1-game-stage"
        tabIndex={-1}
        data-hud-state={view.menu === 0 ? 'closed' : 'open'}
        data-hud-section={view.section}
        data-hud-parent-y={view.parentY}
        data-hud-ready={available}
      >
        {/* This stable host slot is always mounted once, including art failures. */}
        <div className="bm1-world-slot">{viewport}</div>
        {available && !travel && (
          <ViewportPresentation
            raceId={identity?.raceId ?? null}
            equipment={equipment}
            hud={hud}
            definition={definition}
            spatialOverview={spatialOverview ?? []}
            localRouteObjects={localRouteObjects}
            presentedFrameSource={presentedFrameSource}
          />
        )}
        <div ref={setContactOverlay} className="bm1-contact-slot" />
        <TacticalPresentation
          onScan={
            revealed
              ? () => {
                  cheatController.close();
                  constructionController.close();
                  showScan(reports?.scan ?? '');
                }
              : undefined
          }
          model={displayed.tactical}
          available={available && !travel && tacticalArtwork.ready === 'ready'}
          framesPerSecond={definition.framesPerSecond}
        />
        {/* The world keeps running under the player's warp-out ('loading'), so
            deaths there still explode; only the paused arrival hides them. */}
        <ActorExplosion
          source={actorDeathSource}
          presentedFrameSource={presentedFrameSource}
          hud={hud}
          definition={definition}
          available={available && (!travel || routePhase === 'loading')}
        />
        {hud.hull === 0 && (
          <PlayerDeathExplosion
            images={terminalArtwork.images}
            spatial={playerSpatial}
            definitionId={hud.playerDefinitionId}
          />
        )}
        <HudFrameClock
          enabled={available && revealed && !travel}
          framesPerSecond={definition.framesPerSecond}
          advance={advanceHudFrame}
          controller={controller}
        >
          {drawnParentY =>
            available &&
            !travel &&
            displayed.model && (
              <HudArtwork
                raceId={identity?.raceId ?? null}
                plane={plane}
                drawnParentY={drawnParentY}
                model={displayed.model}
                texts={displayed.texts}
                hud={hud}
                controller={hudIntents}
                fleetAvailable={fleet?.ordersAvailable ?? false}
                fleetHealthCover={fleetDisplay.healthCoverPercent}
                technologyWeaponIds={equipment?.technologyWeaponIds ?? []}
                technologyDropIntents={equipment?.technologyDropIntents ?? []}
                technologyNames={
                  equipment?.technologyWeaponIds.map(
                    id => definition.content.weaponDefinitions.find(w => w.id === id)?.name ?? ''
                  ) ?? []
                }
                onTechnologyCommand={onEquipmentCommand}
                fleetSlot={
                  view.section === 'fleet' && fleet?.ordersAvailable ? (
                    <FleetArtwork
                      fleet={fleet}
                      slots={selection.slots}
                      selectedDefinitionId={fleetDisplay.selectedDefinitionId}
                      onHover={fleetSelection.hover}
                      onRollOut={() => controller.hint('')}
                      onSelect={slot => {
                        if (slot > 1) return;
                        onSelectTarget?.(fleetSelection.select(slot));
                      }}
                    />
                  ) : null
                }
                cargoHints={Array.from({ length: 10 }, (_, slot) => {
                  const pod = cargoHold?.positions.find(pod => pod.slot === slot);
                  if (!pod?.tons) return '';
                  const contract = missions?.contracts.find(pod => pod.slot === slot)?.contract;
                  if (!contract) return 'This cargo is personal assets that you currently own.';
                  const name = definition.systems.find(s => s.id === contract.destinationSystemId)!.name;
                  return `This cargo is destined for the planet ${name}.`;
                })}
                powerAllocation={powerAllocation}
                onSetPowerAllocation={onSetPowerAllocation}
                onDumpCargo={slots => {
                  if (onDiscardCargo?.({ slots })?.effect) cargoPods?.spawn();
                }}
                equipmentSlot={
                  construction && visibleHudInventory(view) === 'plans' ? (
                    <ConstructionHud
                      view={construction}
                      onHint={controller.hint}
                      onDelete={index => {
                        const plan = construction.plans[index];
                        return Boolean(plan && onDeletePlan?.(plan.deleteIntent));
                      }}
                      onOpen={index => {
                        const plan = construction.plans[index];
                        if (!plan) return;
                        constructionNameSeed.current = (constructionNameSeed.current + 1) >>> 0;
                        communicationController.close();
                        cheatController.close();
                        closeFleetManagement();
                        constructionController.open({
                          planIndex: index,
                          structureDefinitionId: plan.structureDefinitionId,
                          revision: construction.revision,
                          sessionRevision: construction.sessionRevision,
                          name: proposeStationName(constructionNameSeed.current),
                          // Symbol-3-108813.as:5-13: only the hidden-destination type
                          // initializes loc; other types start without one.
                          destinationSystemId: isConstructionDestinationHidden(plan.structureDefinitionId)
                            ? initialConstructionDestination
                            : null,
                        });
                        playSound('comp3');
                      }}
                    />
                  ) : equipment && onEquipmentCommand && visibleHudInventory(view) === 'equipment' ? (
                    <EquipmentHud
                      view={equipment}
                      channel={view.firingChannel}
                      onCommand={intent => {
                        onEquipmentCommand(intent);
                        controller.finishEquipmentLoad();
                      }}
                    />
                  ) : null
                }
                constructionAvailable={construction !== null}
                onActivate={action => {
                  if (action.startsWith('fleet-') && fleet?.ordersAvailable) {
                    dispatchFleetControl(
                      {
                        ...fleetCommandContext(),
                        definition,
                        overview: spatialOverview ?? [],
                        zoom: playerSpatial.zoom,
                        replaceSelection: fleetSelection.replace,
                        showReport: showScan,
                      },
                      action
                    );
                    return;
                  }
                  if (action === 'transport') {
                    transportInput.activate();
                    return;
                  }
                  if (action === 'map') {
                    openMap();
                    return;
                  }
                  if (action === 'diplomatic-status') {
                    cheatController.close();
                    constructionController.close();
                    showScan(reports?.diplomacy ?? '');
                    return;
                  }
                  if (['cargo', 'statistics', 'power', 'fleet'].includes(action)) playSound('comp1');
                  controller.activate(action);
                }}
              />
            )
          }
        </HudFrameClock>
        {!available && (
          <div className="bm1-hud-status" role={ready === 'failed' || displayed.error ? 'alert' : 'status'}>
            {displayed.error
              ? `Player panel unavailable: ${displayed.error}`
              : ready === 'failed'
                ? 'Player panel artwork could not be loaded.'
                : 'Loading player panel…'}
            {ready === 'failed' && (
              <button
                onClick={() => {
                  retry();
                  terminalArtwork.retry();
                }}
              >
                Retry panel artwork
              </button>
            )}
          </div>
        )}
      </div>
      {vesselPurchaseError && <p role="alert">{vesselPurchaseError}</p>}
      {hud.noticeMessage && (
        <p role="alert" className="bm1-hud-accessible-notice">
          {hud.noticeMessage}
        </p>
      )}
      <nav className="bm1-hud-browser-actions" aria-label="Browser game controls">
        <button onClick={() => controller.showTools()} aria-expanded={view.toolsOpen} aria-label="Game tools and saves">
          Saves and menu
        </button>
        <button onClick={toggleFullscreen}>{fullscreen ? 'Exit full screen' : 'Full screen'}</button>
      </nav>
      {fullscreenError && <p role="alert">{fullscreenError}</p>}
      <DeferredPanel
        id="contact"
        label="Contact panel"
        active={
          (Boolean(worldActivation) || hailRequest > 0) && !mapView.open && !otherCommunicationAttached && !travel
        }
        loader={contactPanel}
        onBusyChange={panelBusyChange}
        panelProps={{
          definition,
          missions,
          fleet,
          fleetBusy,
          fleetMessage,
          onAcquireFleetShip,
          onReleaseFleetShip,
          onHailOwnedShip: entityId => {
            // The source briefly attaches loadcomm before replacing it with
            // fleet selection, so its opening cue still belongs to this hail.
            playLocalCommunicationCue();
            closeFleetManagement();
            fleetSelection.add(entityId);
            controller.activate('fleet');
          },
          onAcceptContract,
          onNegotiateContract,
          planetContact,
          standing,
          hailRequest,
          onHailRefusal: message => {
            controller.hint('No Response...');
            showScan(message);
          },
          onHailStation: station => {
            if (isWormholeGenerator(station.definitionId)) {
              playSound('comp2');
              const placement = definition.systems
                .find(system => system.id === station.systemId)
                ?.stations.find(row => row.id === station.stationId);
              const destination = placement?.destinationSystemId;
              const refusal =
                destination == null
                  ? null
                  : getTravelRestriction(destination, progression?.captain?.experience.navigation ?? 0);
              // mapclick reports the nebula refusal in a type-13 window (Page-1-25841.as:514-518).
              if (refusal) {
                showScan(refusal.message);
                return true;
              }
              playLocalCommunicationCue();
              onHailLocalStation?.(station.id);
              return true;
            }
            if (!fleetManagement || !fleetManagementController.open(station.id, fleetManagement)) return false;
            playLocalCommunicationCue();
            return true;
          },
          onOpenHailedContact: kind => {
            closeFleetManagement();
            playLocalCommunicationCue();
            // An answered planet hail starts its own hail sound; ship and station
            // hail sounds belong to the click on the selected contact.
            if (kind === 'planet') playSound('comm');
          },
          selectedContact,
          onRequestStandDown,
          playerSpatial,
          worldActivation: worldActivation ?? null,
          // Type 25 persists through selection changes, but contact still
          // consumes fresh pointer/H hails so they can replace the attachment.
          available: available && !travel && !otherCommunicationAttached,
          overlay: contactOverlay,
          inputEnabled: hud.hull > 0,
          onOpenChange: contactOpenChange,
          replacedByMap: mapView.open,
          replacedByCommunication: communicationAttached,
          repairs: { repair, onBeginRepair },
          commerce: {
            purchase,
            onPurchaseCargo,
            commodityMarket,
            onCargoTrade,
            onTradeHint: controller.hint,
            resourceSales,
            onSellResource,
            onPurchaseResource,
          },
          equipmentControls: { equipment, onEquipmentCommand },
          constructionControls: { construction, onPurchasePlan },
          shipyard: { vesselOffers, vesselPurchaseBusy, vesselPurchaseError, onPurchaseVessel },
          onPanelBusyChange: panelBusyChange,
        }}
      />
      <DeferredPanel
        id="repair"
        label="Repair panel"
        active={repair.repairing}
        loader={repairPanel}
        fallbackActions={<button onClick={onCancelRepair}>Cancel spatial repair</button>}
        onBusyChange={panelBusyChange}
        panelProps={{
          repair,
          playerSpatial,
          onCancelRepair,
          available: available && !travel,
          overlay: contactOverlay,
          framesPerSecond: definition.framesPerSecond,
        }}
      />
      <DeferredPanel
        id="navigation"
        label="Navigation panel"
        active={mapView.open || travel !== null}
        loader={navigationPanels}
        fallbackActions={!travel && <button onClick={() => mapController.close()}>Close navigation panel</button>}
        onBusyChange={panelBusyChange}
        panelProps={{
          playerDefinitionId: hud.playerDefinitionId,
          map: {
            fleet,
            navigationExperience: progression?.captain?.experience.navigation ?? 0,
            governments: definition.governments,
            controller: mapController,
            route,
            phase: routePhase,
            error: routeError,
            errorRevision: routeErrorRevision,
            errorKind: routeErrorKind,
            available: available && !travel && !communicationAttached,
            replacedByCommunication: communicationAttached,
            overlay: contactOverlay,
            framesPerSecond: definition.framesPerSecond,
            inputEnabled: hud.hull > 0,
            onOpenChange: setMapOpen,
            onDepartTo,
            onMarkerActivate: () => playSound('comp2'),
          },
          travel: { travel, routePhase, onDismissTravel, available, overlay: contactOverlay },
        }}
      />
      <DeferredPanel
        id="communication"
        label="Fleet communication"
        active={reportAttached}
        loader={communicationPanel}
        fallbackActions={<button onClick={() => communicationController.close()}>Close fleet communication</button>}
        onBusyChange={panelBusyChange}
        panelProps={{
          controller: communicationController,
          available: available && !travel,
          overlay: contactOverlay,
          framesPerSecond: definition.framesPerSecond,
          inputEnabled: hud.hull > 0,
          onPlayCue: onPlayCommunicationCue,
        }}
      />
      {onSubmitTextCommand && (
        <DeferredPanel
          id="cheat"
          label="Cheat console"
          active={cheatView.open}
          loader={cheatPanel}
          onBusyChange={panelBusyChange}
          panelProps={{
            controller: cheatController,
            available: available && revealed && !travel,
            overlay: contactOverlay,
            framesPerSecond: definition.framesPerSecond,
            onSubmit: onSubmitTextCommand,
            onPlayCue: playLocalCommunicationCue,
          }}
        />
      )}
      {construction && (
        <DeferredPanel
          id="construction"
          label="Station builder"
          active={constructionView.draft !== null}
          loader={constructionPanel}
          onBusyChange={panelBusyChange}
          fallbackActions={<button onClick={constructionController.close}>Cancel Build</button>}
          panelProps={{
            controller: constructionController,
            inputEnabled: hud.hull > 0,
            plans: construction.plans,
            destinationNames: constructionDestinationNames,
            available: available && revealed && !travel,
            overlay: contactOverlay,
            framesPerSecond: definition.framesPerSecond,
            onBegin: onStartConstruction,
          }}
        />
      )}
      <DeferredPanel
        id="fleet-management"
        label="Fleet management"
        active={fleetManagementAttached && !otherCommunicationAttached && !travel}
        loader={fleetManagementPanel}
        onBusyChange={panelBusyChange}
        fallbackActions={<button onClick={closeFleetManagement}>Exit Menu</button>}
        panelProps={{
          controller: fleetManagementController,
          view: fleetManagement,
          definition,
          available: available && revealed && !travel && !otherCommunicationAttached,
          overlay: contactOverlay,
          framesPerSecond: definition.framesPerSecond,
          onManageFleet,
          onHint: setManagementHint,
        }}
      />
      <section
        ref={tools}
        tabIndex={-1}
        data-game-input="blocked"
        className="bm1-slice-tools"
        aria-label="Game tools and saves"
        hidden={!view.toolsOpen}
      >
        <button onClick={() => controller.hideTools()}>Close game tools</button>
        <button onClick={onReturnToMenu}>Return to menu</button>
        <section className="bm1-audio-settings" aria-label="Browser sound">
          {audioTools}
        </section>
        {saveTools}
      </section>
    </main>
  );
}

/** A neutral host option: host preflight/cancellation owns this hold, never a
 * component timer or arrival acknowledgement. Source cadence is13Hz. */
GameplayPresentation.travelPresentation = devFreeze({
  departureDurationMs: TRAVEL_DEPARTURE_DURATION_MS,
  hidePlayerDuringDeparture: true,
});

GameplayPresentation.deathHoldDurationMs = DEATH_DURATION_MS;
