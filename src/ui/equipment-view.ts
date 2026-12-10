/** Copied immutable equipment/offer read model. Quotes and intents carry no
 * world aliases; every action is revalidated against the current store state. */
import type { AppStoreState } from '../app/app-store';
import type { GameModule } from '../content/game-module';
import { selectSystemGovernments } from '../features/governments/governments';
import { devFreeze } from '../simulation/dev-checks';
import { effectiveStations } from '../simulation/features/effective-stations';
import {
  assessEquipment,
  EquipmentIntentSchema,
  quoteEquipment,
  type EquipmentAssessment,
  type EquipmentIntent,
} from '../simulation/features/equipment';
import { equipmentArmaments } from '../simulation/model/equipment-state';
import { selectPlayerEntity } from '../simulation/model/world-state';

export interface EquipmentView {
  readonly revision: number;
  readonly systemId: number;
  readonly marketAdjustment: number;
  readonly governmentId?: number | null;
  readonly owned: readonly {
    readonly inventoryIndex: number;
    readonly weaponDefinitionId: number | null;
    readonly loadIntents: readonly EquipmentIntent[];
    readonly sellIntent: EquipmentIntent | null;
    readonly sellAmount: number | null;
  }[];
  readonly technologyWeaponIds: readonly (number | null)[];
  readonly technologyDropIntents: readonly (EquipmentIntent | null)[];
  readonly channels: readonly {
    readonly weaponDefinitionId: number | null;
    readonly cooldownRemainingFrames: number;
    readonly hasFired: boolean;
    readonly unequipIntent: EquipmentIntent;
  }[];
  readonly stationEntityId: string | null;
  readonly offers: readonly {
    readonly weaponDefinitionId: number | null;
    readonly refusal: EquipmentAssessment['refusal'];
    readonly price: number | null;
    readonly resourceId: string | null;
    readonly intent: EquipmentIntent | null;
  }[];
}

export function selectEquipmentView(state: AppStoreState, game: GameModule): EquipmentView | null {
  if (!state.world || state.world.status !== 'active') return null;
  const world = state.world,
    player = selectPlayerEntity(world),
    equipment = player.equipment;
  if (!equipment) return null;
  const context = {
    sessionRevision: state.sessionRevision,
    revision: equipment.revision,
    systemId: player.location.systemId,
    playerDefinitionId: player.definitionId,
    stationEntityId: world.selectedTargetEntityId,
  };
  const intent = (
    operation: EquipmentIntent['operation'],
    weaponDefinitionId: number | null,
    inventoryIndex = 0,
    channel: 0 | 1 | 2 = 0
  ) => EquipmentIntentSchema.parse({ ...context, operation, weaponDefinitionId, inventoryIndex, channel });
  const station = world.entities.find(e => e.id === world.selectedTargetEntityId && e.kind === 'station');
  const offers =
    station?.kind === 'station'
      ? (effectiveStations(
          game.definition.systems.find(s => s.id === player.location.systemId)!,
          world.construction,
          game.rules.construction
        ).find(s => s.id === station.stationId)?.equipmentOffers ?? [])
      : [];
  return devFreeze({
    revision: equipment.revision,
    systemId: player.location.systemId,
    marketAdjustment: equipment.marketAdjustment,
    ...(game.rules.governments
      ? {
          governmentId: selectSystemGovernments(
            world,
            game.definition.systems.find(row => row.id === player.location.systemId)!
          ).governmentId,
        }
      : {}),
    // Copied so a view never aliases the world's inventory array.
    technologyWeaponIds: devFreeze([...equipment.technologyWeaponIds]),
    technologyDropIntents: devFreeze(
      equipment.technologyWeaponIds.map((id, index) =>
        id !== null && game.rules.canDropTechnology?.(id) === true ? intent('drop', id, index) : null
      )
    ),
    stationEntityId: station?.id ?? null,
    owned: devFreeze(
      equipment.ownedWeaponIds.map((id, inventoryIndex) => {
        const quote = id === null ? null : quoteEquipment(world, game, id, 'sell');
        return devFreeze({
          inventoryIndex,
          weaponDefinitionId: id,
          loadIntents: devFreeze(([0, 1, 2] as const).map(channel => intent('load', id, inventoryIndex, channel))),
          sellIntent: quote ? intent('sell', id, inventoryIndex) : null,
          sellAmount: quote?.amount ?? null,
        });
      })
    ),
    channels: devFreeze(
      equipmentArmaments(player).map((a, i) =>
        devFreeze({
          weaponDefinitionId: a.weaponDefinitionId,
          cooldownRemainingFrames: a.cooldownRemainingFrames,
          hasFired: a.lastAcceptedShot !== null,
          unequipIntent: intent('unequip', a.weaponDefinitionId, 0, i as 0 | 1 | 2),
        })
      )
    ),
    offers: devFreeze(
      offers.map(id => {
        const assessment = id === null ? null : assessEquipment(world, game, id, 'purchase');
        const quote = assessment?.price ?? null;
        return devFreeze({
          weaponDefinitionId: id,
          refusal: assessment?.refusal ?? null,
          price: quote?.amount ?? null,
          resourceId: quote?.resourceId ?? null,
          intent: quote && assessment?.refusal === null ? intent('purchase', id) : null,
        });
      })
    ),
  });
}
