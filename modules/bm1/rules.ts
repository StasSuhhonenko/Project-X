import type { GameRules } from '@engine/simulation/contracts/game-rules';
import { devFreeze } from '@engine/simulation/dev-checks';
import { asteroids } from './features/asteroids/asteroid-rules';
import { boarding } from './features/boarding/boarding-rules';
import { resolveTextCommand } from './features/cheats/cheat-rules';
import { selectFireTarget } from './features/combat/auto-target';
import { decideNpcCombat, respondToPlayerShot, respondToStandDownRequest } from './features/combat/npc-combat-rules';
import { resolvePrimaryHit } from './features/combat/primary-hit';
import { evaluatePrimaryFire } from './features/combat/primary-weapon';
import { advanceProjectileMotion, getProjectileFlight } from './features/combat/projectile-rules';
import { rechargePlayerShields } from './features/combat/shield-recharge';
import { getSpecialWeapon, selectSpecialEffectSlots } from './features/combat/special-weapon-rules';
import { construction } from './features/construction/construction-rules';
import {
  canDropTechnology,
  createEquipmentMarket,
  evaluateEquipmentPrice,
  purchaseReplacesTechnology,
  validateEquipmentMarket,
} from './features/equipment/equipment-rules';
import { resolveEquipmentPurchase } from './features/equipment/purchase-rules';
import { fleet } from './features/fleet/fleet-rules';
import { createStartingNpc, updateNpcMovement, updatePlayerMovement } from './features/flight/navigation';
import { governments } from './features/governments/government-rules';
import { missions } from './features/missions/mission-rules';
import { createVisitEncounter } from './features/population/encounter-rules';
import {
  resolveLifecycleHit,
  resolveStationHit,
  resolveStationMembership,
  validateGeneratedActor,
  validateStationMembership,
} from './features/population/station-lifecycle';
import { power } from './features/power/power-allocation';
import { production } from './features/production/production-rules';
import { resolveProgression } from './features/progression/progression-rules';
import { evaluateRepairStart, updateRepair } from './features/repair/repair';
import { evaluateVesselPurchase } from './features/shipyard/vessel-purchase';
import { cargoDiscardEffect } from './features/trade/cargo-discard';
import { createCargoMarket, planCargoTransfer, quoteResourceSale } from './features/trade/cargo-rules';
import { quoteResourcePurchase } from './features/trade/resource-purchase';
import { localRoutes } from './features/travel/local-travel';
import { transport } from './features/travel/transport-rules';
import { canDepart, estimateTravel } from './features/travel/travel';
import { createTravelArrival } from './features/travel/travel-arrival';

/** Trusted compatibility implementation; only the BM1 build imports this. */
export const rules: GameRules = devFreeze({
  asteroids,
  selectFireTarget,
  localRoutes,
  power,
  resolveTextCommand,
  boarding,
  decideNpcCombat,
  respondToPlayerShot,
  respondToStandDownRequest,
  missions,
  transport,
  fleet,
  construction,
  production,
  governments,
  createVisitEncounter,
  resolveProgression,
  createCargoMarket,
  planCargoTransfer,
  cargoDiscardEffect,
  quoteResourceSale,
  quoteResourcePurchase,
  evaluateEquipmentPrice,
  resolveEquipmentPurchase,
  createEquipmentMarket,
  canDropTechnology,
  purchaseReplacesTechnology,
  validateEquipmentMarket,
  getProjectileFlight,
  advanceProjectileMotion,
  getSpecialWeapon,
  selectSpecialEffectSlots,
  evaluateVesselPurchase,
  moduleId: 'bm1',
  updatePlayerMovement,
  createStartingNpc,
  updateNpcMovement,
  evaluatePrimaryFire,
  resolvePrimaryHit,
  resolveStationHit,
  resolveLifecycleHit,
  resolveStationMembership,
  validateStationMembership,
  validateGeneratedActor,
  evaluateRepairStart,
  updateRepair,
  rechargePlayerShields,
  estimateTravel,
  canDepart,
  createTravelArrival,
});
