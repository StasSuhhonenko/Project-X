/** Validate a module atomically before exposing its immutable content or rules. */
import { validateAsteroidRules } from '../features/asteroids/asteroids';
import {
  AdditionalGovernmentSystemsSchema,
  GovernmentDeclarationsSchema,
} from '../features/governments/governments-state';
import { PowerChannelDeclarationsSchema } from '../features/power/power-state';
import { validateLocalRouteDeclarations } from '../features/travel/local-routes';
import { FleetManagementDeclarationsSchema, FleetOrderDeclarationsSchema } from '../simulation/contracts/fleet-rules';
import type { GameRules } from '../simulation/contracts/game-rules';
import { SpecialWeaponDefinitionSchema } from '../simulation/contracts/special-weapon-rules';
import { devFreeze } from '../simulation/dev-checks';
import { validateStationMembershipState } from '../simulation/features/station-membership';
import { NoticeMessageSchema } from '../simulation/model/entity-components';
import { createContentCatalog, type ContentCatalog } from './content-catalog';
import { GameModuleSchema, type GameModuleDefinition } from './schemas/game-module';

export interface GameModule {
  readonly definition: GameModuleDefinition;
  readonly catalog: ContentCatalog;
  readonly rules: GameRules;
}

/** Only reviewed local code may supply rules; JSON cannot name/import executable code. */
export function createGameModule(input: unknown, rules: GameRules): GameModule {
  const definition = GameModuleSchema.parse(input);
  if (rules.asteroids) validateAsteroidRules(rules.asteroids);
  validateLocalRouteDeclarations(rules, definition.systems);
  const powerChannels = rules.power ? PowerChannelDeclarationsSchema.parse(rules.power.channels) : undefined;
  if (rules.power) {
    if (typeof rules.power.allocate !== 'function') throw Error('Power requires an allocation policy.');
  }
  if (
    rules.construction &&
    (!Number.isSafeInteger(rules.construction.planCapacity) ||
      rules.construction.planCapacity < 1 ||
      rules.construction.planCapacity > 128 ||
      [
        'evaluatePlanPurchase',
        'evaluateStart',
        'placeStation',
        'travelProgress',
        'completionNotice',
        'stationServices',
      ].some(key => typeof rules.construction![key as keyof NonNullable<GameRules['construction']>] !== 'function'))
  )
    throw Error('Construction requires a bounded plan capacity and complete policy capability.');
  const classifications = rules.governments
    ? GovernmentDeclarationsSchema.parse(rules.governments.classificationIds)
    : undefined;
  const additionalSystems =
    rules.governments?.additionalSystems === undefined
      ? undefined
      : AdditionalGovernmentSystemsSchema.parse(rules.governments.additionalSystems);
  additionalSystems?.forEach(system => {
    if (definition.systems.some(row => row.id === system.id))
      throw Error('Additional government systems must not overlap spatial systems.');
    if (
      [system.governmentId, system.opposingGovernmentId].some(
        id => id !== null && !definition.governments.some(row => row.id === id)
      )
    )
      throw Error('Additional government systems require declared governments.');
  });
  if (
    [rules.governments?.crown, rules.governments?.victory].some(
      hook => hook !== undefined && typeof hook !== 'function'
    )
  )
    throw Error('Government crowning and victory require policy functions.');
  if (rules.governments && typeof rules.governments.classifyEntry !== 'function')
    throw Error('Governments require an entry classification policy.');
  if (
    (rules.missions || rules.governments?.colonise || rules.transport) &&
    typeof rules.transport?.canReachSurface !== 'function'
  )
    throw Error('Surface missions and colonisation require Transport reach policy.');
  if (rules.governments?.colonise !== undefined && typeof rules.governments.colonise !== 'function')
    throw Error('Colonisation requires a policy function.');
  const orders = rules.fleet?.orders;
  const orderDeclarations = orders
    ? FleetOrderDeclarationsSchema.parse({
        declaredOrders: orders.declaredOrders,
        declaredMissions: orders.declaredMissions,
      })
    : undefined;
  if (orders && (typeof orders.resolveOrder !== 'function' || typeof orders.canRecall !== 'function'))
    throw Error('Fleet orders require resolution and recall policies.');
  const management = rules.fleet?.management;
  if (management !== undefined && (!management || !orders || typeof management.opensManagement !== 'function'))
    throw Error('Fleet management requires fleet orders and an access policy.');
  const managementDeclarations = management
    ? FleetManagementDeclarationsSchema.parse(management.declarations)
    : undefined;
  if (
    rules.boarding &&
    (typeof rules.boarding.assessBoarding !== 'function' ||
      typeof rules.boarding.resolveBoarding !== 'function' ||
      !NoticeMessageSchema.safeParse(rules.boarding.beamOverMessage).success)
  )
    throw Error('Boarding requires assessment, resolution and beam notice policies.');
  if (rules.production && typeof rules.production.settleArrival !== 'function')
    throw Error('Production requires a settlement policy.');
  if (
    rules.fleet &&
    (!definition.governments.some(row => row.id === rules.fleet!.ownedGovernmentId) ||
      ['evaluateAcquisition', 'createOwnedShip', 'placeOwnedShip', 'quoteRelease'].some(
        key => typeof rules.fleet![key as keyof typeof rules.fleet] !== 'function'
      ))
  )
    throw Error('Fleet requires a declared owned government and complete policy capability.');
  if (
    rules.missions &&
    (!definition.commerce ||
      !definition.resources.some(resource => resource.id === rules.missions!.paymentResourceId) ||
      [
        'createVisitMissions',
        'resolveContractNegotiation',
        'quoteContractAcceptance',
        'resolveSurfaceMission',
        'describeContractDelivery',
      ].some(key => typeof rules.missions![key as keyof typeof rules.missions] !== 'function'))
  )
    throw Error('Missions require commerce, a payment resource and the complete policy capability.');
  if (definition.commerce && (!rules.createCargoMarket || !rules.planCargoTransfer))
    throw Error('Commerce requires market and transfer policies.');
  if ((typeof rules.getProjectileFlight === 'function') !== (typeof rules.advanceProjectileMotion === 'function'))
    throw Error('Projectile modules require both flight and motion policies.');
  if (definition.equipment && typeof rules.evaluateEquipmentPrice !== 'function')
    throw Error('Equipment content requires a pricing policy.');
  if (
    rules.moduleId !== definition.id ||
    typeof rules.updatePlayerMovement !== 'function' ||
    typeof rules.createStartingNpc !== 'function' ||
    (rules.createVisitEncounter !== undefined && typeof rules.createVisitEncounter !== 'function') ||
    typeof rules.updateNpcMovement !== 'function' ||
    typeof rules.evaluatePrimaryFire !== 'function' ||
    (rules.selectFireTarget !== undefined && typeof rules.selectFireTarget !== 'function') ||
    typeof rules.resolvePrimaryHit !== 'function' ||
    typeof rules.evaluateRepairStart !== 'function' ||
    typeof rules.updateRepair !== 'function' ||
    (rules.rechargePlayerShields !== undefined && typeof rules.rechargePlayerShields !== 'function') ||
    (rules.createTravelArrival !== undefined && typeof rules.createTravelArrival !== 'function') ||
    typeof rules.estimateTravel !== 'function' ||
    typeof rules.canDepart !== 'function'
  ) {
    throw new Error('Selected module rules do not match the content or engine API.');
  }
  if (
    definition.lifecycle &&
    (typeof rules.resolveStationHit !== 'function' ||
      typeof rules.resolveLifecycleHit !== 'function' ||
      typeof rules.resolveStationMembership !== 'function' ||
      typeof rules.validateStationMembership !== 'function' ||
      (definition.lifecycle.spawnShipDefinitionIds.length > 0 && typeof rules.validateGeneratedActor !== 'function'))
  )
    throw new Error('Selected module lifecycle capabilities require matching validated rules.');
  definition.content.weaponDefinitions.forEach(weapon => {
    const input = rules.getSpecialWeapon?.(weapon.id);
    if (input == null) return;
    const special = SpecialWeaponDefinitionSchema.parse(input);
    if (special.kind === 'cloak' || special.kind === 'no-effect') return;
    if (
      !definition.combatGeometry.specialEffects.some(
        visual => visual.id === special.effectDefinitionId && visual.kind === special.kind
      )
    )
      throw Error('Special weapon visual capability is unavailable.');
    if (special.kind === 'pulse' && !rules.selectSpecialEffectSlots)
      throw Error('Pulse weapons require a source roster policy.');
  });
  // Every fresh session starts with no overrides. Reject an impossible baseline
  // before exposing either content or rules, rather than on the first save/hit.
  validateStationMembershipState([], definition.lifecycle, rules);
  return devFreeze({
    definition,
    catalog: createContentCatalog(definition.content),
    rules: devFreeze({
      ...rules,
      ...(rules.asteroids ? { asteroids: devFreeze({ ...rules.asteroids }) } : {}),
      ...(rules.power ? { power: devFreeze({ ...rules.power, channels: powerChannels! }) } : {}),
      ...(rules.governments
        ? {
            governments: devFreeze({
              ...rules.governments,
              classificationIds: classifications!,
              ...(additionalSystems === undefined ? {} : { additionalSystems }),
            }),
          }
        : {}),
      ...(rules.production ? { production: devFreeze({ ...rules.production }) } : {}),
      ...(rules.construction ? { construction: devFreeze({ ...rules.construction }) } : {}),
      ...(rules.fleet
        ? {
            fleet: devFreeze({
              ...rules.fleet,
              ...(orders ? { orders: devFreeze({ ...orders, ...orderDeclarations }) } : {}),
              ...(management && managementDeclarations
                ? { management: devFreeze({ ...management, declarations: managementDeclarations }) }
                : {}),
            }),
          }
        : {}),
      ...(rules.boarding ? { boarding: devFreeze({ ...rules.boarding }) } : {}),
      ...(rules.missions ? { missions: devFreeze({ ...rules.missions }) } : {}),
    }),
  });
}

/** Fetch only the selected build's document; rejected loads never create a store. */
export async function loadGameModule(rules: GameRules, fetcher: typeof fetch = fetch): Promise<GameModule> {
  const response = await fetcher('/game/module.json');
  if (!response.ok) throw new Error(`Could not load game module: HTTP ${response.status}.`);
  return createGameModule(await response.json(), rules);
}
