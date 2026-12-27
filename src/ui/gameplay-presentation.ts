/** The concrete selected gameplay frame, with host-owned scene/tool slots. */
import type { ComponentType, ReactNode } from 'react';
import type { GameModuleDefinition } from '../content/schemas/game-module';
import type { CargoDiscardIntent } from '../features/cargo/cargo-discard';
import type { ContractOfferRef } from '../features/missions/mission-state';
import type { MissionView } from '../features/missions/mission-view';
import type { PowerAllocationIntent } from '../features/power/power-state';
import type { PowerAllocationView } from '../features/power/power-view';
import type { StandDownOutcome } from '../features/stand-down/stand-down';
import type { CargoHoldView, CommodityMarketView, ResourceSalesView } from '../features/trade/cargo-trade-view';
import type { CargoTradeIntent, CargoTradeRefusal } from '../features/trade/cargo-transactions';
import type { PurchaseView } from '../features/trade/purchase-view';
import type { ResourcePurchaseIntent, ResourcePurchaseResult, ResourceSaleIntent } from '../features/trade/trade-rules';
import type { LocalRouteObjectFacts } from '../features/travel/local-route-rules';
import type { RouteErrorKind, RoutePhase, RouteView } from '../features/travel/route-view';
import type { TravelPresentationView } from '../features/travel/travel-presentation-view';
import type { PresentedFrameSource } from '../rendering/contracts/presented-frame';
import type { TextCommandIntent } from '../simulation/contracts/text-command';
import type {
  DeletePlanIntent,
  PlanPurchaseIntent,
  StartConstructionIntent,
} from '../simulation/features/construction';
import type { EquipmentIntent } from '../simulation/features/equipment';
import type { FleetAcquisitionIntent, FleetReleaseIntent } from '../simulation/features/fleet';
import type { FleetManagementIntent } from '../simulation/features/fleet-management';
import type {
  FleetLaunchIntent,
  FleetMissionIntent,
  FleetOrderIntent,
  FleetRecallIntent,
} from '../simulation/features/fleet-orders';
import type { VesselPurchaseIntent } from '../simulation/features/vessel-purchase';
import type { PlayerFeedbackComponent } from '../simulation/model/entity-components';
import type { PlayerIdentity } from '../simulation/model/player-identity';
import type { ActorDeathSource } from './actor-death-source';
import type { ConstructionView } from './construction-view';
import type { PlanetContactView, SelectedContactView } from './contact-view';
import type { EquipmentView } from './equipment-view';
import type { FleetManagementView } from './fleet-management-view';
import type { FleetView } from './fleet-view';
import type { GameHudView } from './game-hud-view';
import type { TravelPresentationOptions } from './module-client';
import type { PlayerSpatialView } from './player-spatial-view';
import type { ProgressionView } from './progression-view';
import type { RepairView } from './repair-view';
import type { SelectedTargetView } from './selected-target-view';
import type { SoundPlayer } from './sound-player';
import type { SpatialOverview, WorldActivation } from './spatial-overview-view';
import type { SystemStandingView } from './system-standing-view';
import type { VesselOfferView } from './vessel-purchase-view';
import type { WorldPublicationSource } from './world-publication-source';

/**
 * The host owns viewport services, validated commands and save operations.
 * Modules consume a frozen HUD projection and own only presentation/navigation.
 * Static capacity/names remain in definition, keyed by hud.playerDefinitionId.
 * sliceTools exposes existing supported panels until their concrete replacement.
 */
export interface GameplayPresentationProps {
  readonly sound: SoundPlayer;
  readonly audioTools: ReactNode;
  readonly powerAllocation?: PowerAllocationView | null;
  readonly onSetPowerAllocation?: ((intent: PowerAllocationIntent) => boolean) | undefined;
  readonly construction?: ConstructionView | null;
  readonly onPurchasePlan?: (intent: PlanPurchaseIntent) => boolean;
  readonly onDeletePlan?: (intent: DeletePlanIntent) => boolean;
  readonly onStartConstruction?: (intent: StartConstructionIntent) => boolean;
  /** Present only for modules with a text policy; true means values changed. */
  readonly onSubmitTextCommand?: ((intent: TextCommandIntent) => boolean) | undefined;
  readonly onIssueFleetOrder?: (intent: FleetOrderIntent) => boolean;
  readonly onSetFleetMission?: (intent: FleetMissionIntent) => boolean;
  readonly onLaunchStowedFleet?: (intent?: FleetLaunchIntent) => boolean;
  readonly onRecallFleet?: (intent: FleetRecallIntent) => boolean;
  readonly onPublishFleetNotice?: (message: string) => boolean;
  readonly onSelectTarget?: (entityId: string | null) => boolean | void;
  readonly fleet?: FleetView | null;
  /** Present only with management. Null means there is no qualifying station in this visit. */
  readonly fleetManagement?: FleetManagementView | null;
  readonly onManageFleet?: (intent: FleetManagementIntent) => boolean;
  readonly fleetBusy?: boolean;
  readonly fleetMessage?: string | null;
  readonly onAcquireFleetShip?: ((intent: FleetAcquisitionIntent) => void) | undefined;
  readonly onReleaseFleetShip?: ((intent: FleetReleaseIntent) => boolean) | undefined;
  readonly missions?: MissionView | null;
  readonly onAcceptContract?: (ref: ContractOfferRef) => boolean;
  readonly onNegotiateContract?: (ref: ContractOfferRef) => boolean;
  /** Combined surface/boarding Transport; historical name preserves module clients. */
  readonly onTransportToSurface?: () => boolean;
  readonly cargoHold?: CargoHoldView | null;
  readonly onDiscardCargo?: ((intent: CargoDiscardIntent) => { readonly effect: boolean } | null) | undefined;
  readonly commodityMarket?: CommodityMarketView | null;
  readonly onCargoTrade?: ((intent: CargoTradeIntent) => CargoTradeRefusal | null) | undefined;
  /** Ask the hailed ship, which targets the player, to stop attacking. */
  readonly onRequestStandDown?: ((entityId: string) => StandDownOutcome) | undefined;
  readonly resourceSales?: ResourceSalesView | null;
  readonly onSellResource?: ((intent: ResourceSaleIntent) => boolean) | undefined;
  readonly onPurchaseResource?: ((intent: ResourcePurchaseIntent) => ResourcePurchaseResult | null) | undefined;
  readonly definition: GameModuleDefinition;
  /** Frozen display-only names; never mutable faction definitions or credentials. */
  readonly identity: PlayerIdentity | null;
  readonly hud: GameHudView;
  readonly standing: SystemStandingView | null;
  /** Frozen simulation facts; optional for presentations without status consumers. */
  readonly progression?: ProgressionView | null;
  /** Latest outcome only; modules observe new revisions rather than replaying a save. */
  readonly communication: PlayerFeedbackComponent['communication'];
  /** Cosmetic sound for this displayed revision; rejects stale/session/duplicate calls. */
  readonly onPlayCommunicationCue: (sequence: number) => void;
  readonly target: SelectedTargetView | null;
  /** Present only with the selected module's targeting assistance policy. */
  readonly targeting?: import('../simulation/features/fire-target').FireTargetContext | undefined;
  /** Existing world facts for local contact inspection; no implied hail access. */
  readonly planetContact: PlanetContactView | null;
  readonly selectedContact: SelectedContactView | null;
  /** One validated pointer activation; sequence distinguishes repeated clicks. */
  readonly worldActivation?: WorldActivation | null;
  readonly spatialOverview?: SpatialOverview;
  readonly localRouteObjects?: readonly LocalRouteObjectFacts[] | null | undefined;
  readonly onHailLocalStation?: ((stationEntityId: string) => void) | undefined;
  readonly spatialHint?: string;
  /** Optional display-rate geometry. Subscribe only in overlays that need it. */
  readonly presentedFrameSource?: PresentedFrameSource | undefined;
  /** Every completed publication, for optional module death artwork. */
  readonly actorDeathSource?: ActorDeathSource;
  /** Synchronous read-only observations; no simulation commands cross this seam. */
  readonly worldPublicationSource?: WorldPublicationSource;
  /** Successful player replacement completion, including same-hull refits. */
  readonly playerVesselRevision?: number;
  readonly fleetAcquisitionRevision?: number;
  readonly repair: RepairView;
  readonly purchase: PurchaseView | null;
  readonly equipment?: EquipmentView | null | undefined;
  readonly onEquipmentCommand?: ((intent: EquipmentIntent) => void) | undefined;
  readonly vesselOffers: readonly VesselOfferView[];
  readonly vesselPurchaseBusy: boolean;
  readonly vesselPurchaseError: string | null;
  readonly onPurchaseVessel: (intent: VesselPurchaseIntent) => void;
  readonly route: RouteView | null;
  readonly routePhase: RoutePhase;
  /** Loading facts become an arrival summary only after routePhase returns ready. */
  readonly travel: TravelPresentationView | null;
  /** Acknowledge a ready summary; cannot commit travel or acknowledge view readiness. */
  readonly onDismissTravel: () => void;
  readonly routeError: string | null;
  readonly routeErrorKind: RouteErrorKind | null;
  /** Changes on every refusal/failure, including repeated identical messages. */
  readonly routeErrorRevision: number;
  /** Bound to the displayed session, origin and selected destination. */
  readonly onSelectDestination: (systemId: number | null) => void;
  readonly onDepart: () => void;
  /** Select a marker and request departure in the same guarded host intent. */
  readonly onDepartTo: (systemId: number) => void;
  /** Bound to the displayed merchant/session; revalidates current quantities. */
  readonly onPurchaseCargo: (quantityTons: number) => void;
  readonly playerSpatial: PlayerSpatialView | null;
  /** Re-evaluate current eligibility/payment at dispatch; quotes are never approvals. */
  readonly onBeginRepair: () => void;
  /** Existing unrefunded cancellation; unmounting artwork does not cancel repair. */
  readonly onCancelRepair: () => void;
  /** Clear authoritative selection through the existing validated command. */
  readonly onClearTarget: () => void;
  readonly viewport: ReactNode;
  readonly sliceTools: ReactNode;
  readonly saveTools: ReactNode;
  readonly onReturnToMenu: () => void;
  /** Report artwork readiness; blocked flight input never pauses world time. */
  readonly onInputAvailabilityChange: (available: boolean) => void;
  /**
   * False while the host prepares this scene invisibly beneath the previous
   * screen (menu, death screen or prior session). Until it is true the
   * presentation must not attach its own input listeners, start clocks or play
   * audio. The host already withholds simulation ticks and flight input.
   */
  readonly revealed: boolean;
  /**
   * Report whether everything the presentation needs to show its complete first
   * view (artwork, and resources for interactions it exposes immediately) is
   * prepared. The host reveals the scene only after `ready` and a first complete
   * spatial frame; `failed` keeps the previous screen with retry/cancel recovery.
   * Report again whenever the state changes; the host ignores reports after
   * reveal, so later incremental preparation never hides a shown scene.
   */
  readonly onPresentationReadyChange: (readiness: PresentationReadiness) => void;
}

/** Presentation preparation state reported to the host's scene reveal gate. */
export type PresentationReadiness = 'pending' | 'ready' | 'failed';

export type GameplayPresentation = ComponentType<GameplayPresentationProps> & {
  /** Adds session input preferences without saved state. Also receives an idle
   * sample when its context changes, before flight input becomes available. */
  readonly sampleControls?:
    | ((
        controls: import('../simulation/commands/player-controls').PlayerControls,
        context: { readonly sessionRevision: number; readonly vesselRevision: number }
      ) => import('../simulation/commands/player-controls').PlayerControls)
    | undefined;
  /** Milliseconds to retain an existing, inert gameplay scene after death. Omission switches immediately. */
  readonly deathHoldDurationMs?: number;
  readonly travelPresentation?: TravelPresentationOptions;
  /**
   * `'player-controls'` draws the engine's standard touch layout on touch-first
   * devices: a d-pad for speed and turning, fire buttons for armed channels and
   * zoom buttons. Omit it to show no touch controls.
   */
  readonly touchControls?: 'player-controls';
};
