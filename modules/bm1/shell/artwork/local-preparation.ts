/**
 * Artwork every local interaction in one system can show, prepared before the
 * scene is revealed and during the departure hold for the destination.
 *
 * Loaded lazily (see panel-loaders.ts): importing this module also loads the
 * panel code it projects from, which is exactly the code preparation a system
 * needs. Every path comes from a panel's own projection, so the prepared set
 * cannot drift from what that panel displays.
 *
 * Scope is bounded to one system: its planet and stations, the NPC ships
 * currently present, the planet's ship listing, its stations' equipment offers
 * and the player's own sale/navigation ink. NPCs that appear later reconcile
 * through the same set; only their tactical portrait waits, never the HUD.
 */
import type { PixiSceneDefinition } from '@engine/rendering/pixi/configuration';
import type { EquipmentView } from '@engine/ui/equipment-view';
import type { FleetView } from '@engine/ui/fleet-view';
import { cheatPresentationAssets } from '../../features/cheats/ui/cheat-presentation';
import { merchantArtworkAssets } from '../../features/trade/ui/merchant-panel';
import { communicationArtworkAssets } from '../../features/communication/ui/communication-presentation';
import { constructionAssets } from '../../features/construction/ui/construction-content';
import { contactSceneAssets } from '../../features/contact/ui/contact-presentation';
import { equipmentSaleViewAssets } from '../../features/equipment/ui/equipment-sale';
import { fleetManagementArtworkAssets } from '../../features/fleet/ui/management/fleet-management-content';
import { repairArtworkAssets } from '../../features/repair/ui/repair-presentation';
import { shipyardVesselAssets } from '../../features/shipyard/ui/shipyard-preview';
import { tacticalDefinitionAssets } from '../tactical/tactical-content';
import { navigationVesselAssets } from '../../features/travel/ui/navigation-panels';

export interface LocalPreparationInput {
  readonly fleet?: FleetView | null | undefined;
  /** The host's effective systems plus the module's validated Pixi artwork. */
  readonly definition: PixiSceneDefinition;
  readonly systemId: number;
  readonly playerDefinitionId: number;
  /** NPC ship definitions currently in the system (none for a destination). */
  readonly npcDefinitionIds: readonly number[];
  readonly equipment: EquipmentView | null;
}

export function localInteractionAssets({
  fleet,
  definition,
  systemId,
  playerDefinitionId,
  npcDefinitionIds,
  equipment,
}: LocalPreparationInput): readonly string[] {
  const system = definition.systems.find(candidate => candidate.id === systemId);
  const stations = system?.stations ?? [];
  const stationDefinitionIds = stations.map(station => station.structureDefinitionId);
  const equipmentOfferIds = [
    ...stations.flatMap(station => station.equipmentOffers ?? []),
    ...(equipment?.offers.map(offer => offer.weaponDefinitionId) ?? []),
  ];
  return [
    ...new Set([
      ...contactSceneAssets({
        definition,
        systemId,
        stationDefinitionIds,
        equipmentOfferIds,
        stationMarket: stations.some(station => (station.commodityMarketSlots?.length ?? 0) > 0),
      }),
      ...[...stationDefinitionIds, ...npcDefinitionIds].flatMap(tacticalDefinitionAssets),
      ...merchantArtworkAssets(),
      ...(system?.planet.offeredEntityDefinitionIds ?? []).flatMap(id => (id === null ? [] : shipyardVesselAssets(id))),
      ...(equipment ? equipmentSaleViewAssets(equipment, fleet) : []),
      ...(fleet?.ordersAvailable ? fleetManagementArtworkAssets(fleet.ships) : []),
      ...navigationVesselAssets(playerDefinitionId),
      ...communicationArtworkAssets(),
      ...cheatPresentationAssets(),
      ...constructionAssets(),
      ...repairArtworkAssets(),
    ]),
  ];
}
