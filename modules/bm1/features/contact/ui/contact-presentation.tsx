/** Original click-to-contact ink over the stable host viewport. Contact panels
 * consume implemented world facts; unported diplomacy stays absent.
 * Route attachment, scale and focus are transient and never enter saves. */
import type { ComponentProps } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import type { ContractOfferRef } from '@engine/features/missions/mission-state';
import type { MissionView } from '@engine/features/missions/mission-view';
import type { StandDownOutcome } from '@engine/features/stand-down/stand-down';
import type { CommodityMarketView, ResourceSalesView } from '@engine/features/trade/cargo-trade-view';
import type { CargoTradeIntent, CargoTradeRefusal } from '@engine/features/trade/cargo-transactions';
import type { PurchaseView } from '@engine/features/trade/purchase-view';
import type {
  ResourcePurchaseIntent,
  ResourcePurchaseResult,
  ResourceSaleIntent,
} from '@engine/features/trade/trade-rules';
import type { PixiSceneDefinition as GameModuleDefinition } from '@engine/rendering/pixi/configuration';
import type { EquipmentIntent } from '@engine/simulation/features/equipment';
import type { FleetAcquisitionIntent, FleetReleaseIntent } from '@engine/simulation/features/fleet';
import type { VesselPurchaseIntent } from '@engine/simulation/features/vessel-purchase';
import type { PlanetContactView, SelectedContactView } from '@engine/ui/contact-view';
import type { EquipmentView } from '@engine/ui/equipment-view';
import type { FleetView } from '@engine/ui/fleet-view';
import type { PlayerSpatialView } from '@engine/ui/player-spatial-view';
import type { RepairView } from '@engine/ui/repair-view';
import type { WorldActivation } from '@engine/ui/spatial-overview-view';
import type { SystemStandingView } from '@engine/ui/system-standing-view';
import type { VesselOfferView } from '@engine/ui/vessel-purchase-view';
import { DeferredPanel, type PanelBusyChange } from '../../../shell/deferred-panel';
import { displayedStep } from '../../../shell/frame-step';
import { equipmentSalePanel, merchantPanel, shipyardPanel } from '../../../shell/panel-loaders';
import { usePresentationClock } from '../../../shell/use-presentation-clock';
import { worldToSourceStage } from '../../../world/source-geometry';
import { isWormholeGenerator } from '../../construction/construction-rules';
import type { ContactConstructionProps } from '../../construction/ui/plan-offers';
import { equipmentAsset, equipmentContent } from '../../equipment/ui/equipment-content';
import { MissionPanel, missionPanelAssets } from '../../missions/ui/mission-panel';
import { shipyardAsset, shipyardContent } from '../../shipyard/ui/shipyard-content';
import { requestStationShipPreview } from '../../shipyard/ui/station-ship-offers';
import { commerceAsset, commerceIcon } from '../../trade/ui/commerce-content';
import { ContactArtwork } from './contact-artwork';
import { contactAsset, contactContent } from './contact-content';
import { createContactController } from './contact-controller';
import { contactOwnsKey } from './contact-keys';
import { CONTACT_LAYOUT as layout } from './contact-layout';
import { createContactReadModel, hailHostility } from './contact-read-model';
import { fleetHailDeployment, requestContactHail } from './hail-access';

/** Merchant quotes, trade feedback and optional planet resource exchange. */
export interface ContactCommerceProps {
  readonly commodityMarket?: CommodityMarketView | null;
  readonly onCargoTrade?: ((intent: CargoTradeIntent) => CargoTradeRefusal | null) | undefined;
  readonly onTradeHint?: ((text: string) => void) | undefined;
  readonly resourceSales?: ResourceSalesView | null;
  readonly onSellResource?: ((intent: ResourceSaleIntent) => boolean) | undefined;
  readonly onPurchaseResource?: ((intent: ResourcePurchaseIntent) => ResourcePurchaseResult | null) | undefined;
  readonly purchase: PurchaseView | null;
  readonly onPurchaseCargo: (quantityTons: number) => void;
}

/** Equipment is absent when the selected module offers no equipment controls. */
export interface ContactEquipmentProps {
  readonly equipment?: EquipmentView | null | undefined;
  readonly onEquipmentCommand?: ((intent: EquipmentIntent) => void) | undefined;
}

/** Vessel offers and the renderer preflight/replacement feedback they share. */
export interface ContactShipyardProps {
  readonly vesselOffers: readonly VesselOfferView[];
  readonly vesselPurchaseBusy: boolean;
  readonly vesselPurchaseError: string | null;
  readonly onPurchaseVessel: (intent: VesselPurchaseIntent) => void;
}

/** Authoritative repair projection and its guarded start command. */
export interface ContactRepairProps {
  readonly repair: RepairView;
  readonly onBeginRepair: () => void;
}

export interface ContactPresentationProps {
  readonly inputEnabled?: boolean;
  readonly constructionControls?: ContactConstructionProps | undefined;
  readonly fleet?: FleetView | null | undefined;
  readonly fleetBusy?: boolean | undefined;
  readonly fleetMessage?: string | null | undefined;
  readonly onAcquireFleetShip?: ((intent: FleetAcquisitionIntent) => void) | undefined;
  readonly onReleaseFleetShip?: ((intent: FleetReleaseIntent) => boolean) | undefined;
  readonly missions?: MissionView | null;
  readonly onAcceptContract?: ((ref: ContractOfferRef) => boolean) | undefined;
  readonly onNegotiateContract?: ((ref: ContractOfferRef) => boolean) | undefined;
  readonly standing?: SystemStandingView | null;
  readonly hailRequest?: number;
  readonly onHailRefusal?: (message: string) => void;
  readonly onHailOwnedShip?: ((entityId: string) => void) | undefined;
  readonly onHailStation?: ((station: Extract<SelectedContactView, { kind: 'station' }>) => boolean) | undefined;
  readonly onOpenHailedContact?: ((kind: (PlanetContactView | SelectedContactView)['kind']) => void) | undefined;
  readonly onPanelBusyChange?: PanelBusyChange | undefined;
  readonly playerSpatial: PlayerSpatialView;
  readonly worldActivation?: WorldActivation | null;
  readonly replacedByMap?: boolean;
  readonly replacedByCommunication?: boolean;
  readonly definition: GameModuleDefinition;
  readonly planetContact: PlanetContactView | null;
  readonly selectedContact: SelectedContactView | null;
  /** Apologize at a hostile ship's hail; the store answers for the ship. */
  readonly onRequestStandDown?: ((entityId: string) => StandDownOutcome) | undefined;
  readonly available: boolean;
  readonly overlay: HTMLElement | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly commerce: ContactCommerceProps;
  readonly equipmentControls?: ContactEquipmentProps;
  readonly shipyard: ContactShipyardProps;
  readonly repairs: ContactRepairProps;
}

/** Only authored regions block world picking. Layer-1 blocker is painted first
 * and exact actionable regions last, so Exit remains reachable above it. */
export function ContactPresentation({
  inputEnabled = true,
  constructionControls,
  fleet,
  fleetBusy,
  fleetMessage,
  onAcquireFleetShip,
  onReleaseFleetShip,
  missions = null,
  onAcceptContract,
  onNegotiateContract,
  standing = null,
  hailRequest = 0,
  onHailOwnedShip,
  onHailStation,
  onOpenHailedContact,
  onHailRefusal,
  definition,
  planetContact,
  selectedContact,
  onRequestStandDown,
  playerSpatial,
  available,
  overlay,
  onOpenChange,
  worldActivation,
  replacedByMap = false,
  replacedByCommunication = false,
  onPanelBusyChange,
  commerce: {
    purchase,
    onPurchaseCargo,
    commodityMarket = null,
    onCargoTrade,
    onTradeHint,
    resourceSales = null,
    onSellResource,
    onPurchaseResource,
  },
  equipmentControls: { equipment, onEquipmentCommand } = {},
  shipyard: { vesselOffers, vesselPurchaseBusy, vesselPurchaseError, onPurchaseVessel },
  repairs: { repair, onBeginRepair },
}: ContactPresentationProps) {
  const controller = useMemo(createContactController, []);
  const [saleOpen, setSaleOpen] = useState(false);
  const [merchantOpen, setMerchantOpen] = useState(false);
  const [missionOpen, setMissionOpen] = useState(false);
  const [previewId, setPreviewId] = useState<number | null>(null);
  const [attemptId, setAttemptId] = useState<number | null>(null);
  const [fleetAttemptShips, setFleetAttemptShips] = useState<readonly string[] | null>(null);
  const view = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const exit = useRef<SVGGElement>(null);
  const previousOpen = useRef(false);
  const previousPurchaseBusy = useRef(false);
  // Symbol-3-83473.as:52: remove the communication clip only after the
  // authoritative roster confirms acquisition, including a synchronous commit.
  useEffect(() => {
    if (fleetAttemptShips === null || !fleet?.ships.some(ship => !fleetAttemptShips.includes(ship.ownedShipId))) return;
    setFleetAttemptShips(null);
    controller.close();
  }, [fleetAttemptShips, fleet, controller]);
  const activationSequence = useRef<number | null>(null);
  const lastHailRequest = useRef(0);
  // All three source callers converge here before contact attachment.
  const hail = useCallback(
    (contact: PlanetContactView | SelectedContactView) => {
      // Page1:1015–1017 removes the provisional comm instead of opening it.
      // Ownership comes from the host's deployment join, never a display name.
      if (contact.kind === 'npc-ship' && fleetHailDeployment(contact.id, fleet)) {
        controller.close();
        onHailOwnedShip?.(contact.id);
        return;
      }
      // Page-1-25841.as:988-994 routes type 85 before ordinary station access.
      if (contact.kind === 'station' && isWormholeGenerator(contact.definitionId)) {
        controller.close();
        onHailStation?.(contact);
        return;
      }
      requestContactHail(
        contact,
        standing,
        playerSpatial,
        definition,
        (route, id) => {
          if (contact.kind === 'station' && onHailStation?.(contact)) {
            controller.close();
            return;
          }
          onOpenHailedContact?.(contact.kind);
          controller.open(route, id, hailHostility(contact));
        },
        message => onHailRefusal?.(message),
        equipment?.technologyWeaponIds
      );
    },
    [
      controller,
      standing,
      equipment?.technologyWeaponIds,
      playerSpatial,
      definition,
      onHailRefusal,
      fleet,
      onHailOwnedShip,
      onHailStation,
      onOpenHailedContact,
    ]
  );
  useEffect(() => {
    if (previousPurchaseBusy.current && !vesselPurchaseBusy && !vesselPurchaseError) controller.close();
    previousPurchaseBusy.current = vesselPurchaseBusy;
  }, [controller, vesselPurchaseBusy, vesselPurchaseError]);
  const contact = view.route === 'planet' ? planetContact : view.route === 'selected' ? selectedContact : null;
  const matches = contact && contact.id === view.id;
  const contract =
    missions?.offers.find(row =>
      contact?.kind === 'planet'
        ? row.ref.kind === 'planet'
        : contact?.kind === 'station' && row.ref.stationId === contact.stationId
    ) ?? null;
  const offer = contact?.kind === 'npc-ship' && purchase?.merchantEntityId === contact.id ? purchase : null;
  const market = commodityMarket?.merchantEntityId === contact?.id ? commodityMarket : null;
  const displayed = useMemo(() => {
    try {
      return {
        model: matches
          ? createContactReadModel(contact, definition, offer, view.purchaseHint, market, {
              hostility: view.hostility,
              reply: view.reply,
            })
          : null,
        error: null,
      };
    } catch (error) {
      return { model: null, error: error instanceof Error ? error.message : 'Contact unavailable' };
    }
  }, [matches, contact, definition, offer, view.purchaseHint, market, view.hostility, view.reply]);
  const open = displayed.model !== null;
  const contactOffers = vesselOffers.filter(offer =>
    contact?.kind === 'station'
      ? offer.intent.stationEntityId === contact.id
      : offer.intent.stationEntityId === undefined
  );
  const vesselOffer =
    previewId === null ? null : (contactOffers.find(offer => offer.intent.vesselDefinitionId === previewId) ?? null);
  const hull = vesselOffers[0]?.intent.playerDefinitionId;
  useEffect(() => {
    setPreviewId(null);
    controller.close();
  }, [controller, hull]);
  useEffect(() => {
    if (!open) {
      setPreviewId(null);
      setFleetAttemptShips(null);
      setSaleOpen(false);
      setMerchantOpen(false);
      setMissionOpen(false);
    }
  }, [open]);
  useEffect(() => {
    if ((previewId === null && !saleOpen) || !planetContact || vesselPurchaseBusy) return;
    // Station type23 has no planet-bounds exit (Symbol3:113894).
    if (previewId !== null && contact?.kind === 'station') return;
    const point = worldToSourceStage(
      { x: planetContact.relativeX, y: planetContact.relativeY },
      { x: 0, y: 0 },
      playerSpatial.zoom
    );
    if (point.x < -50 || point.x > 700 || point.y < -50 || point.y > 450) controller.close();
  }, [previewId, saleOpen, planetContact, playerSpatial.zoom, vesselPurchaseBusy, controller, contact?.kind]);
  const shipOffers =
    contact?.kind === 'station'
      ? (definition.systems
          .find(system => system.id === contact.systemId)
          ?.stations.find(station => station.id === contact.stationId)
          ?.shipOffers?.map(id => contactOffers.find(offer => offer.intent.vesselDefinitionId === id) ?? null) ?? [])
      : (definition.systems
          .find(system => system.id === planetContact?.systemId)
          ?.planet.offeredEntityDefinitionIds.map(
            id => contactOffers.find(offer => offer.intent.vesselDefinitionId === id) ?? null
          ) ?? []);
  useEffect(
    () => controller.reconcile(planetContact?.id ?? null, selectedContact?.id ?? null),
    [controller, planetContact?.id, selectedContact?.id]
  );
  // Source addselectship()/deselectship() remove the communication attachment,
  // including a planet contact that was open before a selection changed.
  useEffect(() => controller.close(), [controller, selectedContact?.id]);
  useEffect(() => {
    if (!available || hailRequest === lastHailRequest.current) return;
    lastHailRequest.current = hailRequest;
    const contact = selectedContact ?? planetContact;
    if (contact) hail(contact);
  }, [available, hailRequest, selectedContact, planetContact, hail]);
  // A repeated click has its own sequence. Open after selection reconciliation,
  // so selecting a station cannot immediately tear down its new contact panel.
  useEffect(() => {
    if (!available || !worldActivation || activationSequence.current === worldActivation.sequence) return;
    activationSequence.current = worldActivation.sequence;
    // A construction marker owns a local scan, even though its spatial kind
    // is station. It must never enter the completed-station hail route.
    if (worldActivation.construction === 'pending') return;
    // A planet hails on its first click: it is never a selection target.
    if (worldActivation.kind === 'planet' && worldActivation.id === planetContact?.id) hail(planetContact);
    // Source release selects an unselected station or ship; a later click on
    // that selected target hails it. This is identity-based, with no
    // double-click time window.
    if (
      (worldActivation.kind === 'station' || worldActivation.kind === 'npc-ship') &&
      worldActivation.selectedBefore &&
      worldActivation.id === selectedContact?.id
    )
      hail(selectedContact);
  }, [controller, worldActivation, available, planetContact, selectedContact, playerSpatial, definition, hail]);
  // Source loadcomm replaces the existing communication attachment. Discard
  // contact navigation so closing the map cannot resurrect its previous clip.
  useEffect(() => {
    if (replacedByMap) controller.close();
  }, [controller, replacedByMap]);
  useEffect(() => {
    if (replacedByCommunication) controller.close();
  }, [controller, replacedByCommunication]);
  useEffect(() => {
    onOpenChange(open);
    return () => onOpenChange(false);
  }, [onOpenChange, open]);
  useEffect(() => {
    if (open && available) exit.current?.querySelector<SVGGElement>('[role="button"]')?.focus();
    if (!open && previousOpen.current && !replacedByCommunication)
      overlay?.closest<HTMLElement>('.bm1-game-stage')?.focus();
    previousOpen.current = open;
  }, [open, available, replacedByCommunication, overlay]);
  const growing = view.scale < layout.maximumScale;
  const fraction = usePresentationClock(
    open && available && growing,
    definition.framesPerSecond,
    controller.advance,
    view.revision,
    growing
  );
  // SVG ink and its child hit regions share a transform. Routing and observed
  // scale still come from the controller's committed source frame.
  const displayedScale = displayedStep(view.scale, layout.maximumScale, layout.growthPerFrame, fraction);
  useEffect(() => {
    if (!inputEnabled) return;
    if (!open || !available) return;
    const down = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'q' || !contactOwnsKey(event)) return;
      event.preventDefault();
      controller.close();
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, [inputEnabled, available, controller, open]);
  const model = displayed.model;

  return (
    <>
      {displayed.error && <p role="alert">Contact unavailable: {displayed.error}</p>}
      {overlay &&
        available &&
        model &&
        createPortal(
          missionOpen && onAcceptContract && onNegotiateContract ? (
            <MissionPanel
              contract={contract}
              definition={definition}
              scale={view.scale}
              displayedScale={displayedScale}
              onClose={controller.close}
              onAccept={onAcceptContract}
              onNegotiate={onNegotiateContract}
            />
          ) : merchantOpen && market?.kind === 'station' && onCargoTrade ? (
            <DeferredPanel
              key="merchant"
              id="merchant"
              label="Commodity merchant"
              active
              loader={merchantPanel}
              onBusyChange={onPanelBusyChange}
              fallbackActions={<button onClick={controller.close}>Close commodity merchant</button>}
              panelProps={{
                inputEnabled,
                market,
                scale: view.scale,
                displayedScale,
                onTrade: onCargoTrade,
                onClose: controller.close,
                onHint: onTradeHint ?? (() => {}),
              }}
            />
          ) : saleOpen && equipment && onEquipmentCommand ? (
            <DeferredPanel
              key="sale"
              id="equipment-sale"
              label="Equipment sale"
              active
              loader={equipmentSalePanel}
              onBusyChange={onPanelBusyChange}
              fallbackActions={<button onClick={() => setSaleOpen(false)}>Return to planet listing</button>}
              panelProps={{
                view: equipment,
                definition,
                onCommand: onEquipmentCommand,
                onExit: () => setSaleOpen(false),
                resourceSales,
                onSellResource,
                onTradeHint,
                fleet,
                onReleaseFleetShip,
              }}
            />
          ) : vesselOffer ? (
            <DeferredPanel
              key="shipyard"
              id="shipyard"
              label="Ship preview"
              active
              loader={shipyardPanel}
              onBusyChange={onPanelBusyChange}
              fallbackActions={
                <button
                  onClick={() => {
                    setPreviewId(null);
                    setAttemptId(null);
                    setFleetAttemptShips(null);
                  }}
                >
                  Exit ship preview
                </button>
              }
              panelProps={{
                offer: vesselOffer,
                definition,
                busy: vesselPurchaseBusy,
                error: attemptId === previewId ? vesselPurchaseError : null,
                fleet,
                fleetBusy,
                fleetMessage: fleetAttemptShips === null ? null : fleetMessage,
                onAcquireFleetShip: onAcquireFleetShip
                  ? intent => {
                      setFleetAttemptShips(fleet?.ships.map(ship => ship.ownedShipId) ?? []);
                      onAcquireFleetShip(intent);
                    }
                  : undefined,
                onExit: () => {
                  setPreviewId(null);
                  setAttemptId(null);
                  setFleetAttemptShips(null);
                },
                onPurchase: intent => {
                  setFleetAttemptShips(null);
                  setAttemptId(intent.vesselDefinitionId);
                  onPurchaseVessel(intent);
                },
              }}
            />
          ) : (
            <ContactArtwork
              keyboardEnabled={inputEnabled}
              onRequestStandDown={onRequestStandDown}
              constructionControls={constructionControls}
              onPlanPurchased={() => {
                onTradeHint?.('You have just purchased a station plan...');
                controller.close();
              }}
              model={model}
              contract={contract}
              stationId={contact?.kind === 'station' ? contact.stationId : undefined}
              onAcceptContract={onAcceptContract}
              onOpenMission={onAcceptContract && onNegotiateContract ? () => setMissionOpen(true) : undefined}
              scale={view.scale}
              displayedScale={displayedScale}
              offer={offer}
              repair={repair}
              exitRef={exit}
              onClose={controller.close}
              onPurchaseHint={controller.purchaseHint}
              onHostileReply={controller.reply}
              onBeginRepair={onBeginRepair}
              onPurchaseCargo={onPurchaseCargo}
              onPurchaseResource={onPurchaseResource}
              shipOffers={shipOffers}
              equipment={equipment}
              definition={definition}
              commodityMarket={market}
              onCargoTrade={onCargoTrade}
              onTradeHint={onTradeHint}
              onOpenMerchant={() => setMerchantOpen(true)}
              onEquipmentCommand={
                onEquipmentCommand
                  ? intent => {
                      onEquipmentCommand(intent);
                      controller.close();
                    }
                  : undefined
              }
              onOpenEquipmentSale={
                model.kind === 'planet' && equipment && (planetContact?.populationBillions ?? 0) > 0
                  ? () => setSaleOpen(true)
                  : undefined
              }
              onPreviewShip={id => {
                const ship = definition.content.entityDefinitions.find(
                  entity => entity.id === id && entity.category === 'ship'
                );
                if (contact?.kind === 'station' && ship?.category === 'ship') {
                  requestStationShipPreview(
                    contact.systemId,
                    ship.sizeClass,
                    standing,
                    () => {
                      setPreviewId(id);
                      setAttemptId(null);
                    },
                    message => onHailRefusal?.(message)
                  );
                  return;
                }
                setPreviewId(id);
                setAttemptId(null);
              }}
            />
          ),
          overlay
        )}
    </>
  );
}

/** Facts that decide which contact artwork a system shows. */
export interface ContactSceneInput {
  readonly definition: Pick<GameModuleDefinition, 'systems'>;
  readonly systemId: number | null;
  /** Station portraits to include (the selected one, or every local station). */
  readonly stationDefinitionIds: readonly number[];
  /** Equipment offer icons shown by the contact listing. */
  readonly equipmentOfferIds: readonly (number | null)[];
  /** Whether a station commodity market (and its icon) can be shown. */
  readonly stationMarket: boolean;
}

/** Frames, planet and station portraits, planet listing ships and offer icons.
 * The one projection shared by the open contact and local preparation. Its
 * systems come from the host and include completed station services. */
export function contactSceneAssets({
  definition,
  systemId,
  stationDefinitionIds,
  equipmentOfferIds,
  stationMarket,
}: ContactSceneInput) {
  const system = definition.systems.find(system => system.id === systemId);
  const planet = contactContent.planets.find(planet => planet.systemId === system?.id);
  const stations = contactContent.stations.filter(station => stationDefinitionIds.includes(station.definitionId));
  const offers: readonly (number | null)[] = [
    ...(system?.planet.offeredEntityDefinitionIds ?? []),
    ...(system?.stations
      .filter(station => stationDefinitionIds.includes(station.structureDefinitionId))
      .flatMap(station => station.shipOffers ?? []) ?? []),
  ];
  return [
    ...missionPanelAssets(),
    ...contactContent.planes.map(plane => contactAsset(plane.asset)),
    ...(stationMarket ? [commerceAsset(commerceIcon(105).file)] : []),
    ...(planet ? [contactAsset(planet.asset)] : []),
    ...stations.map(station => contactAsset(station.asset)),
    ...shipyardContent.ships.filter(ship => offers.includes(ship.definitionId)).map(ship => shipyardAsset(ship.asset)),
    ...equipmentContent.icons
      .filter(icon => equipmentOfferIds.includes(icon.id))
      .map(icon => equipmentAsset(icon.file)),
  ];
}

/** Prepare current contacts/listing offers, never every planet or ship portrait.
 * Nested sale/preview preparation belongs to its own deferred presentation. */
export function contactPresentationAssets({
  definition,
  planetContact,
  selectedContact,
  equipmentControls: { equipment } = {},
  commerce: { commodityMarket },
}: ComponentProps<typeof ContactPresentation>) {
  return contactSceneAssets({
    definition,
    systemId: planetContact?.systemId ?? null,
    stationDefinitionIds: selectedContact?.kind === 'station' ? [selectedContact.definitionId] : [],
    equipmentOfferIds: equipment?.offers.map(offer => offer.weaponDefinitionId) ?? [],
    stationMarket: commodityMarket?.kind === 'station',
  });
}
