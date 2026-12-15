/** Focused module pricing/entry rules. Ownership and payment stay engine-owned. */
import { z } from 'zod';
import type { ShipDefinition, WeaponDefinition } from '../../content/schemas/game-content';
import type { SystemDefinition } from '../../content/schemas/game-module';
import type { GovernmentCensusEntry } from '../../features/governments/governments';
import type { Position } from '../model/entity-components';
import { SystemStandingSchema } from '../model/lifecycle-state';
import { ProgressionDeltaSchema } from '../model/progression-schema';

/** Optional technology ownership policy; absence preserves every held item. */
export interface EquipmentTechnologyRules {
  /** Optional purchase effects; absence keeps ordinary equipment behavior. */
  resolveEquipmentPurchase?(facts: EquipmentPurchaseFacts): EquipmentPurchaseResult | null;
  /** Absent means a purchase replaces no held technology. */
  purchaseReplacesTechnology?(heldId: number, boughtId: number): boolean;
  /** Absent means technology cannot be dropped. */
  canDropTechnology?(technologyId: number): boolean;
}

export const EquipmentPriceSchema = z
  .object({
    resourceId: z.string().min(1),
    amount: z.number().finite().nonnegative(),
    minimumBalance: z.number().finite().nonnegative(),
    /** Some currencies settle fractional debits to whole units after payment. */
    roundBalanceDown: z.boolean().optional(),
  })
  .strict()
  .readonly();
export type EquipmentPrice = z.infer<typeof EquipmentPriceSchema>;
export interface EquipmentPriceContext {
  readonly operation: 'purchase' | 'sell';
  readonly playerPosition: Position;
  readonly cameraZoom: number;
  readonly vessel: ShipDefinition;
  readonly weapon: WeaponDefinition;
  readonly system: SystemDefinition;
  readonly marketAdjustment: number;
}
export interface EquipmentMarketContext {
  readonly system: SystemDefinition;
  readonly randomState: number;
}
export const EquipmentMarketSchema = z
  .object({
    marketAdjustment: z.number().finite(),
    randomState: z.number().int().min(0).max(0xffffffff),
  })
  .strict()
  .readonly();
export type EquipmentMarket = z.infer<typeof EquipmentMarketSchema>;

export interface EquipmentPurchaseFacts {
  readonly weaponDefinitionId: number;
  readonly systems: readonly GovernmentCensusEntry[];
  readonly standingSystemIds: readonly number[];
}
export const EquipmentPurchaseResultSchema = z
  .object({
    kind: z.enum(['technology', 'service']),
    standing: z.array(SystemStandingSchema).readonly(),
    progression: ProgressionDeltaSchema,
  })
  .strict()
  .readonly();
export type EquipmentPurchaseResult = z.infer<typeof EquipmentPurchaseResultSchema>;
