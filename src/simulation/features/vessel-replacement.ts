/** One validated vessel reset shared by purchases and earned replacements. */
import type { GameModule } from '../../content/game-module';
import { createPowerAllocation } from '../../features/power/power';
import { totalCargoTons } from '../../features/cargo/cargo-quantities';
import { VesselReplacementSchema, type VesselReplacement } from '../contracts/vessel-replacement';
import { ResourceBalancesSchema } from '../model/entity-components';
import { createEquipment } from '../model/equipment-state';
import { commitWorld } from '../model/world-schema';
import { selectPlayerEntity, type WorldState } from '../model/world-state';

/** Identity, cargo, position, targets, in-flight shots and RNG survive a refit. */
export function replacePlayerVessel(world: WorldState, gameModule: GameModule, input: VesselReplacement): WorldState {
  const replacement = VesselReplacementSchema.parse(input);
  const vessel = gameModule.catalog.getShipDefinition(replacement.vesselDefinitionId);
  if (!vessel) throw Error('Replacement vessel is unavailable.');
  const player = selectPlayerEntity(world);
  const cargoTons = totalCargoTons(player.inventory.cargo);
  if (!Number.isSafeInteger(cargoTons) || cargoTons > vessel.cargoCapacity)
    throw Error('Replacement vessel cannot hold the current cargo.');
  vessel.startingWeaponIds.forEach(id => {
    if (id !== null && !gameModule.catalog.getWeaponDefinition(id)) throw Error('Replacement weapon is unavailable.');
  });
  if (replacement.refill && player.inventory.resources[replacement.refill.resourceId] === undefined)
    throw Error('Replacement refill resource is unavailable.');
  const weaponId = vessel.startingWeaponIds[0];
  const weapon = weaponId === null ? null : gameModule.catalog.getWeaponDefinition(weaponId);
  const resources = ResourceBalancesSchema.parse({
    ...player.inventory.resources,
    ...(replacement.refill ? { [replacement.refill.resourceId]: replacement.refill.units } : {}),
  });
  return commitWorld({
    ...world,
    ...(gameModule.rules.power ? { powerAllocation: createPowerAllocation(gameModule.rules.power) } : {}),
    entities: world.entities.map(entity =>
      entity.id !== player.id
        ? entity
        : {
            ...player,
            definitionId: vessel.id,
            specialStatus: {
              ...player.specialStatus,
              cloaked: replacement.resetCloak ? false : player.specialStatus.cloaked,
            },
            location: { ...player.location, rotationDegrees: replacement.rotationDegrees },
            motion: replacement.motion,
            condition: {
              hull: vessel.maximumHull,
              shields: vessel.maximumShields,
              energy: replacement.energy,
              repairing: false,
            },
            inventory: { ...player.inventory, resources },
            equipment: gameModule.definition.equipment
              ? {
                  ...createEquipment(
                    gameModule.definition.equipment.inventoryCapacity,
                    vessel.startingWeaponIds,
                    id => gameModule.catalog.getWeaponDefinition(id)!.cooldownFrames,
                    player.equipment?.marketAdjustment ?? 0
                  ),
                  technologyWeaponIds: player.equipment?.technologyWeaponIds ?? [],
                  revision: (player.equipment?.revision ?? 0) + 1,
                }
              : null,
            armament: {
              weaponDefinitionId: weaponId,
              cooldownRemainingFrames: weapon?.cooldownFrames ?? 0,
              shotSequence: 0,
              resolvedShotSequence: 0,
              lastAcceptedShot: null,
            },
          }
    ),
  });
}

/**
 * True when a command between ticks, such as Transport, replaced the player's
 * vessel on its way from `before` to `after`.
 *
 * Contract: between ticks, only `replacePlayerVessel` gives the player a new
 * firing-channel (`armament`) object; every other command carries the existing
 * object over. Identity therefore also catches a same-hull refit, which keeps the
 * hull ID. Ticks do rebuild `armament` (weapon cooldowns count down), so never
 * compare worlds a tick apart. Keep the contract when adding commands that touch
 * the player: rebuild `armament` only through `replacePlayerVessel`.
 */
export function replacedPlayerVessel(before: WorldState, after: WorldState): boolean {
  return selectPlayerEntity(after).armament !== selectPlayerEntity(before).armament;
}
