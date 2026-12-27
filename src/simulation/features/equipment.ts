/** Atomic equipment operations. Modules quote prices; this owner validates
 * session/offer/owned-copy identity and publishes payment and slot changes once. */
import { z } from 'zod';
import type { GameModule } from '../../content/game-module';
import { selectGovernmentCensus } from '../../features/governments/governments';
import { selectPopulation } from '../../features/production/production';
import {
  EquipmentMarketSchema,
  EquipmentPriceSchema,
  EquipmentPurchaseResultSchema,
} from '../contracts/equipment-rules';
import { devFreeze } from '../dev-checks';
import { createArmament, type PrimaryWeaponState } from '../model/armament-state';
import { ResourceBalancesSchema, RuntimeEntityIdSchema } from '../model/entity-components';
import {
  canonicalTechnologySlots,
  canUseOwnedWeapon,
  createEquipment,
  FiringChannelSchema,
  grantOwnedWeapon,
} from '../model/equipment-state';
import { applyStandingUpdates } from '../model/lifecycle-state';
import { applyProgressionDelta } from '../model/progression-state';
import { commitWorld } from '../model/world-schema';
import { selectPlayerEntity, type WorldState } from '../model/world-state';
import { effectiveStations, effectiveSystem } from './effective-stations';

export const EquipmentIntentSchema = z
  .object({
    sessionRevision: z.number().int().nonnegative(),
    revision: z.number().int().nonnegative(),
    systemId: z.number().int().positive(),
    playerDefinitionId: z.number().int().positive(),
    operation: z.enum(['purchase', 'load', 'unequip', 'sell', 'drop']),
    weaponDefinitionId: z.number().int().positive().nullable(),
    inventoryIndex: z.number().int().nonnegative().max(63),
    channel: FiringChannelSchema,
    stationEntityId: RuntimeEntityIdSchema.nullable(),
  })
  .strict()
  .readonly();
export type EquipmentIntent = z.infer<typeof EquipmentIntentSchema>;

/** Entering a system samples its price once. Restore/refit never re-sample. */
export function enterEquipmentMarket(world: WorldState, game: Pick<GameModule, 'definition' | 'rules'>): WorldState {
  const player = selectPlayerEntity(world);
  const equipment = player.equipment;
  if (!equipment) return world;
  const declaredSystem = game.definition.systems.find(s => s.id === player.location.systemId)!;
  const system = effectiveSystem(world, game, declaredSystem);
  const market = EquipmentMarketSchema.parse(
    game.rules.createEquipmentMarket?.(devFreeze({ system, randomState: world.randomState })) ?? {
      marketAdjustment: 0,
      randomState: world.randomState,
    }
  );
  if (
    game.rules.validateEquipmentMarket &&
    game.rules.validateEquipmentMarket(system, market.marketAdjustment) !== true
  )
    throw Error('Invalid equipment market policy result.');
  return commitWorld({
    ...world,
    randomState: market.randomState,
    entities: world.entities.map(e =>
      e.id === player.id ? { ...player, equipment: { ...equipment, marketAdjustment: market.marketAdjustment } } : e
    ),
  });
}

/** New hull defaults initialize ownership and all channels together. The start's
 * technology, already validated against the module's catalogue and capacity,
 * fills technology slots from the first. */
export function initializeEquipment(
  world: WorldState,
  game: GameModule,
  startingTechnologyWeaponIds: readonly number[] = []
): WorldState {
  const config = game.definition.equipment;
  if (!config) return world;
  const player = selectPlayerEntity(world),
    vessel = game.catalog.getShipDefinition(player.definitionId)!;
  return commitWorld({
    ...world,
    entities: world.entities.map(e =>
      e.id === player.id
        ? {
            ...player,
            equipment: createEquipment(
              config.inventoryCapacity,
              vessel.startingWeaponIds,
              id => game.catalog.getWeaponDefinition(id)!.cooldownFrames,
              0,
              startingTechnologyWeaponIds
            ),
          }
        : e
    ),
  });
}

/** Policy sees declared facts only; ownership and all effects settle together. */
export function resolveEquipmentPurchase(world: WorldState, game: GameModule, weaponDefinitionId: number) {
  const policy = game.rules.resolveEquipmentPurchase;
  if (!policy) return null;
  const result = policy(
    devFreeze({
      weaponDefinitionId,
      systems: selectGovernmentCensus(world, game),
      standingSystemIds: game.definition.lifecycle?.standingSystemIds ?? [],
    })
  );
  if (result === null) return null;
  const parsed = EquipmentPurchaseResultSchema.parse(result);
  if ((parsed.kind === 'technology') !== game.definition.equipment!.technologyWeaponIds.includes(weaponDefinitionId))
    throw Error('Purchase kind differs from declared technology ownership.');
  return parsed;
}

/** Assessment and commit share this sole eligibility/price implementation. */
export const EquipmentAssessmentSchema = z
  .object({
    price: EquipmentPriceSchema.nullable(),
    refusal: z.enum(['unavailable', 'ship-too-small', 'duplicate', 'inventory-full', 'funds']).nullable(),
  })
  .strict()
  .readonly();
export type EquipmentAssessment = z.infer<typeof EquipmentAssessmentSchema>;
export function assessEquipment(
  world: WorldState,
  game: GameModule,
  weaponId: number,
  operation: 'purchase' | 'sell'
): EquipmentAssessment {
  const refused = (refusal: NonNullable<EquipmentAssessment['refusal']>): EquipmentAssessment =>
    devFreeze({ price: null, refusal });
  const player = selectPlayerEntity(world),
    equipment = player.equipment;
  const config = game.definition.equipment,
    weapon = game.catalog.getWeaponDefinition(weaponId);
  const vessel = game.catalog.getShipDefinition(player.definitionId);
  const declaredSystem = game.definition.systems.find(s => s.id === player.location.systemId);
  const system = declaredSystem ? effectiveSystem(world, game, declaredSystem) : undefined;
  if (
    world.status !== 'active' ||
    player.condition.repairing ||
    !equipment ||
    !weapon ||
    !vessel ||
    !system ||
    !config?.supportedWeaponIds.includes(weaponId)
  )
    return refused('unavailable');
  if (operation === 'purchase') {
    const station = world.entities.find(e => e.id === world.selectedTargetEntityId && e.kind === 'station');
    if (
      !station ||
      station.kind !== 'station' ||
      !effectiveStations(system, world.construction, game.rules.construction)
        .find(s => s.id === station.stationId)
        ?.equipmentOffers?.includes(weaponId)
    )
      return refused('unavailable');
    if (vessel.sizeClass < weapon.minimumSizeClass) return refused('ship-too-small');
    if (
      !config.technologyWeaponIds.includes(weaponId) &&
      resolveEquipmentPurchase(world, game, weaponId)?.kind !== 'service' &&
      !equipment.ownedWeaponIds.includes(null)
    )
      return refused('inventory-full');
  }
  if (operation === 'sell' && (!equipment.ownedWeaponIds.includes(weaponId) || selectPopulation(world, system) <= 0))
    return refused('unavailable');
  if (
    operation === 'sell' &&
    config.technologyWeaponIds.includes(weaponId) &&
    game.rules.canDropTechnology?.(weaponId) === true
  )
    return refused('unavailable');
  const price = game.rules.evaluateEquipmentPrice?.(
    devFreeze({
      operation,
      vessel,
      weapon,
      system,
      marketAdjustment: equipment.marketAdjustment,
      playerPosition: player.location.position,
      cameraZoom: world.cameraZoom,
    })
  );
  if (!price) return refused('unavailable');
  const parsed = EquipmentPriceSchema.parse(price),
    balance = player.inventory.resources[parsed.resourceId];
  if (balance === undefined) return refused('unavailable');
  if (operation === 'purchase' && balance < Math.max(parsed.minimumBalance, parsed.amount)) return refused('funds');
  if (operation === 'purchase' && config.technologyWeaponIds.includes(weaponId)) {
    if (equipment.technologyWeaponIds.includes(weaponId)) return refused('duplicate');
    const hasSpace =
      equipment.technologyWeaponIds.length < config.inventoryCapacity ||
      equipment.technologyWeaponIds.some(
        id => id === null || game.rules.purchaseReplacesTechnology?.(id, weaponId) === true
      );
    if (!hasSpace) return refused('inventory-full');
  }
  return devFreeze({
    price: parsed,
    refusal: null,
  });
}
/** Quotes grant no mutation authority; commands assess current facts again. */
export function quoteEquipment(world: WorldState, game: GameModule, weaponId: number, operation: 'purchase' | 'sell') {
  const assessment = assessEquipment(world, game, weaponId, operation);
  return assessment.refusal === null ? assessment.price : null;
}

/** Rejection returns the exact previous world. A stale view cannot spend twice,
 * move a replacement item, or act on a station selected in a later session. */
export function applyEquipmentIntent(
  world: WorldState,
  game: GameModule,
  sessionRevision: number,
  input: EquipmentIntent
): WorldState {
  const intent = EquipmentIntentSchema.parse(input);
  const player = selectPlayerEntity(world),
    equipment = player.equipment,
    config = game.definition.equipment;
  if (
    world.status !== 'active' ||
    player.condition.repairing ||
    !equipment ||
    !config ||
    intent.sessionRevision !== sessionRevision ||
    intent.revision !== equipment.revision ||
    intent.systemId !== player.location.systemId ||
    intent.playerDefinitionId !== player.definitionId
  )
    return world;
  const id = intent.weaponDefinitionId;
  const channels: [PrimaryWeaponState, ...typeof equipment.additionalArmaments] = [
    player.armament,
    ...equipment.additionalArmaments,
  ];
  let owned = [...equipment.ownedWeaponIds],
    technologies = [...equipment.technologyWeaponIds];
  let resources = player.inventory.resources;
  let candidate = world;
  if (intent.operation === 'purchase') {
    if (id === null || intent.stationEntityId !== world.selectedTargetEntityId) return world;
    const price = quoteEquipment(world, game, id, 'purchase');
    if (!price) return world;
    const remainder = resources[price.resourceId]! - price.amount;
    resources = { ...resources, [price.resourceId]: price.roundBalanceDown ? Math.floor(remainder) : remainder };
    if (config.technologyWeaponIds.includes(id)) {
      // Replacement frees its own position even when every technology slot is occupied.
      technologies = technologies.map(held =>
        held !== null && game.rules.purchaseReplacesTechnology?.(held, id) === true ? null : held
      );
      const empty = technologies.indexOf(null);
      if (empty >= 0) technologies[empty] = id;
      if (empty < 0) technologies.push(id);
    }
    const effect = resolveEquipmentPurchase(world, game, id);
    if (!config.technologyWeaponIds.includes(id) && effect?.kind !== 'service')
      owned = [...grantOwnedWeapon(equipment, id).ownedWeaponIds];
    if (effect) {
      candidate = {
        ...world,
        lifecycle: {
          ...world.lifecycle,
          systemStanding: applyStandingUpdates(world.lifecycle.systemStanding, effect.standing),
        },
      };
      candidate = applyProgressionDelta(candidate, effect.progression, game.definition.progression);
    }
  }
  if (intent.operation === 'load' || intent.operation === 'sell') {
    if (id === null || owned[intent.inventoryIndex] !== id) return world;
    if (config.technologyWeaponIds.includes(id) && game.rules.canDropTechnology?.(id) === true) return world;
    const weapon = game.catalog.getWeaponDefinition(id);
    if (!weapon || !config.supportedWeaponIds.includes(id)) return world;
    if (intent.operation === 'load') {
      if (!canUseOwnedWeapon(game.catalog.getShipDefinition(player.definitionId)!, weapon)) return world;
      const count = owned.filter(ownedId => ownedId === id).length;
      const equipped = channels.filter(channel => channel.weaponDefinitionId === id).length;
      // Original loader moves the first matching channel when every owned copy
      // is already loaded. Duplicate copies may occupy different channels.
      if (count <= equipped) {
        const first = channels.findIndex(channel => channel.weaponDefinitionId === id);
        if (first >= 0) channels[first] = createArmament(null);
      }
      channels[intent.channel] = createArmament(id, weapon.cooldownFrames);
    }
    if (intent.operation === 'sell') {
      const price = quoteEquipment(world, game, id, 'sell');
      if (!price) return world;
      // Two finite values can still sum to Infinity; the parse rejects that in
      // every build.
      resources = ResourceBalancesSchema.parse({
        ...resources,
        [price.resourceId]: resources[price.resourceId]! + price.amount,
      });
      // Original sale removes the first owned copy and clears EVERY matching
      // channel even if another owned copy survives.
      owned[owned.indexOf(id)] = null;
      channels.forEach((channel, index) => {
        if (channel.weaponDefinitionId === id) channels[index] = createArmament(null);
      });
    }
  }
  if (intent.operation === 'drop') {
    if (
      id === null ||
      technologies[intent.inventoryIndex] !== id ||
      !config.technologyWeaponIds.includes(id) ||
      game.rules.canDropTechnology?.(id) !== true
    )
      return world;
    technologies[intent.inventoryIndex] = null;
  }
  if (intent.operation === 'unequip') {
    if (channels[intent.channel]!.weaponDefinitionId !== intent.weaponDefinitionId) return world;
    channels[intent.channel] = createArmament(null);
  }
  return commitWorld({
    ...candidate,
    entities: world.entities.map(e =>
      e.id === player.id
        ? {
            ...player,
            armament: channels[0],
            inventory: { ...player.inventory, resources },
            equipment: {
              ...equipment,
              revision: equipment.revision + 1,
              ownedWeaponIds: owned,
              technologyWeaponIds: canonicalTechnologySlots(technologies),
              additionalArmaments: [channels[1], channels[2]],
            },
          }
        : e
    ),
  });
}
