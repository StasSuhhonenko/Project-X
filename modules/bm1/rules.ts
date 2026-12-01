import type { GameRules } from '@engine/simulation/contracts/game-rules';
import { boarding } from './boarding-rules';
import { createCargoMarket, planCargoTransfer, quoteResourceSale } from './features/trade/cargo-rules';
import { resolveTextCommand } from './cheat-rules';
import { construction } from './construction-rules';
import { createVisitEncounter } from './encounter-rules';
import { createEquipmentMarket, evaluateEquipmentPrice, validateEquipmentMarket } from './equipment-rules';
import { fleet } from './fleet-rules';
import { createStartingNpc, updateNpcMovement, updatePlayerMovement } from './features/flight/navigation';
import { missions } from './features/missions/mission-rules';
import { decideNpcCombat, respondToPlayerShot } from './npc-combat-rules';
import { resolvePrimaryHit } from './primary-hit';
import { evaluatePrimaryFire } from './primary-weapon';
import { resolveProgression } from './progression-rules';
import { advanceProjectileMotion, getProjectileFlight } from './projectile-rules';
import { evaluateRepairStart, updateRepair } from './repair';
import { quoteResourcePurchase } from './features/trade/resource-purchase';
import { rechargePlayerShields } from './shield-recharge';
import { getSpecialWeapon, selectSpecialEffectSlots } from './special-weapon-rules';
import {
  resolveLifecycleHit,
  resolveStationHit,
  resolveStationMembership,
  validateGeneratedActor,
  validateStationMembership,
} from './station-lifecycle';
import { canDepart, estimateTravel } from './features/travel/travel';
import { createTravelArrival } from './features/travel/travel-arrival';
import { evaluateVesselPurchase } from './vessel-purchase';

/** Trusted compatibility implementation; only the BM1 build imports this. */
export const rules: GameRules = Object.freeze({
  apiVersion: 35,
  resolveTextCommand,
  boarding,
  decideNpcCombat,
  respondToPlayerShot,
  missions,
  fleet,
  construction,
  createVisitEncounter,
  resolveProgression,
  createCargoMarket,
  planCargoTransfer,
  quoteResourceSale,
  quoteResourcePurchase,
  evaluateEquipmentPrice,
  createEquipmentMarket,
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
