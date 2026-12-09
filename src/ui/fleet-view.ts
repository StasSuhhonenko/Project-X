/** Frozen fleet read model. Intent prices are display data, never authority. */
import type { AppStoreState } from '../app/app-store';
import type { GameModule } from '../content/game-module';
import type { FleetAcquisitionDecision, FleetReleaseQuote } from '../simulation/contracts/fleet-rules';
import {
  quoteFleetAcquisition,
  quoteFleetRelease,
  type FleetAcquisitionIntent,
  type FleetReleaseIntent,
} from '../simulation/features/fleet';
import { selectPlayerEntity } from '../simulation/model/world-state';
import { selectVesselOfferSources } from './vessel-purchase-view';

export interface FleetView {
  readonly ordersAvailable: boolean;
  /** Next free actor slot at system entry, before encounters and fleet deployments. */
  readonly entrySlotCount: number;
  /** Current next free actor slot, including holes left by removals. */
  readonly slotCursor: number;
  /** Deployment actor-slot order, omitting removed actors. */
  readonly deployments: readonly {
    readonly ownedShipId: string;
    readonly entityId: string;
    readonly orderId: string | null;
    readonly slot: number;
  }[];
  readonly ships: readonly {
    readonly ownedShipId: string;
    readonly definitionId: number;
    readonly name: string;
    readonly systemId: number | null;
    readonly entityId: string | null;
    readonly orderId: string | null;
    readonly missionId: string | null;
  }[];
  readonly acquisitionOffers: readonly {
    readonly intent: FleetAcquisitionIntent;
    readonly decision: FleetAcquisitionDecision | null;
  }[];
  readonly releaseOffers: readonly {
    readonly intent: FleetReleaseIntent;
    readonly definitionId: number;
    readonly name: string;
    readonly quote: FleetReleaseQuote;
  }[];
}

export function selectFleetView(state: AppStoreState, game: GameModule): FleetView | null {
  const world = state.world;
  if (!game.rules.fleet || !world?.fleet) return null;
  const fleet = world.fleet;
  const player = selectPlayerEntity(world);
  const planet = world.entities.find(actor => actor.kind === 'planet');
  const currency = { sessionRevision: state.sessionRevision, rosterRevision: fleet.nextOwnedShipSequence };
  return Object.freeze({
    ordersAvailable: Boolean(game.rules.fleet.orders),
    entrySlotCount: world.entryActorSlotCount,
    slotCursor: world.specialActorSlots.length,
    deployments: Object.freeze(
      world.specialActorSlots.flatMap((entityId, slot) => {
        const link = fleet.deployments.find(link => link.entityId === entityId);
        return link
          ? [
              Object.freeze({
                ownedShipId: link.ownedShipId,
                entityId: link.entityId,
                orderId: link.orderId ?? null,
                slot,
              }),
            ]
          : [];
      })
    ),
    ships: Object.freeze(
      fleet.ships.map(ship =>
        Object.freeze({
          ownedShipId: ship.id,
          definitionId: ship.definitionId,
          name: ship.name,
          systemId: ship.systemId,
          entityId: fleet.deployments.find(link => link.ownedShipId === ship.id)?.entityId ?? null,
          orderId: fleet.deployments.find(link => link.ownedShipId === ship.id)?.orderId ?? null,
          missionId: ship.missionId ?? null,
        })
      )
    ),
    acquisitionOffers: Object.freeze(
      !planet || world.status !== 'active'
        ? []
        : selectVesselOfferSources(world, game).flatMap(source =>
            [...new Set(source.ids)].flatMap(id => {
              if (id === null || !game.catalog.getShipDefinition(id)) return [];
              return [
                Object.freeze({
                  intent: Object.freeze({
                    ...currency,
                    systemId: player.location.systemId,
                    planetEntityId: planet.id,
                    ...(source.stationEntityId ? { stationEntityId: source.stationEntityId } : {}),
                    vesselDefinitionId: id,
                  }),
                  decision: quoteFleetAcquisition(world, game, id, source.stationEntityId),
                }),
              ];
            })
          )
    ),
    releaseOffers: Object.freeze(
      world.specialActorSlots.flatMap(entityId => {
        const link = fleet.deployments.find(link => link.entityId === entityId);
        if (!link) return [];
        const ship = fleet.ships.find(ship => ship.id === link.ownedShipId)!;
        const quote = quoteFleetRelease(world, game, ship.id, link.entityId);
        return quote
          ? [
              Object.freeze({
                intent: Object.freeze({ ...currency, ownedShipId: ship.id, entityId: link.entityId }),
                definitionId: ship.definitionId,
                name: ship.name,
                quote,
              }),
            ]
          : [];
      })
    ),
  });
}

/** Invalidation inputs omit actor motion, damage percentages and tick counters:
 * those are not displayed here. Death/release change the authoritative join;
 * ordinary station removal and selection change the available source set. */
export function selectFleetInputs(state: AppStoreState) {
  const world = state.world;
  if (!world?.fleet) return null;
  const player = selectPlayerEntity(world);
  return {
    fleet: world.fleet,
    actorSlots: world.specialActorSlots,
    entryActorSlotCount: world.entryActorSlotCount,
    sessionRevision: state.sessionRevision,
    systemId: player.location.systemId,
    resources: player.inventory.resources,
    marketAdjustment: player.equipment?.marketAdjustment ?? null,
    repairing: player.condition.repairing,
    status: world.status,
    selectedTargetEntityId: world.selectedTargetEntityId,
    planetEntityId: world.entities.find(actor => actor.kind === 'planet')?.id ?? null,
    stationEntityIds: world.entities
      .filter(actor => actor.kind === 'station')
      .map(actor => actor.id)
      .join(','),
  };
}
