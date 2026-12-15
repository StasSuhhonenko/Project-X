/** Module policies receive readonly facts. The engine validates their results
 * before using them to change cargo, stock or resource balances. */
import { z } from 'zod';
import type { ShipDefinition } from '../../content/schemas/game-content';
import type { SystemDefinition } from '../../content/schemas/game-module';
import { UInt32Schema } from '../../random/seeded-random';
import type { Position, ResourceBalances } from '../../simulation/model/entity-components';
import { CargoGoodsIdSchema, CargoQuantitySchema, MAX_CARGO_SLOT_CAPACITY, type CargoPods } from '../cargo/cargo-state';
import { GoodsTermsSchema, TradeDemandSchema, TradeOfferSchema, type GoodsTerms, type TradeOffer } from './trade-state';

export { MAX_CARGO_SLOT_CAPACITY } from '../cargo/cargo-state';
export const CommerceDefinitionSchema = z
  .object({
    slotCapacity: z.number().int().min(1).max(MAX_CARGO_SLOT_CAPACITY),
    goods: z
      .array(
        z
          .object({ id: CargoGoodsIdSchema, label: z.string().min(1) })
          .strict()
          .readonly()
      )
      .min(1)
      .max(512)
      .readonly(),
  })
  .strict()
  .readonly();
export type CommerceDefinition = z.infer<typeof CommerceDefinitionSchema>;
export const CargoTransferPlanSchema = z
  .object({
    feedback: z.string().min(1).max(160).optional(),
    positions: z
      .array(
        z
          .object({
            slot: z
              .number()
              .int()
              .min(0)
              .max(MAX_CARGO_SLOT_CAPACITY - 1),
            tons: CargoQuantitySchema,
          })
          .strict()
          .readonly()
      )
      .min(1)
      .max(MAX_CARGO_SLOT_CAPACITY)
      .readonly(),
    amount: CargoQuantitySchema,
  })
  .strict()
  .readonly();
export type CargoTransferPlan = z.infer<typeof CargoTransferPlanSchema>;
export const CargoMarketResultSchema = z
  .object({
    supply: TradeOfferSchema.nullable(),
    demand: TradeDemandSchema.nullable(),
    rows: z.array(GoodsTermsSchema).max(32).readonly(),
    randomState: UInt32Schema,
  })
  .strict()
  .readonly();
export type CargoMarketResult = z.infer<typeof CargoMarketResultSchema>;
export interface CargoMarketContext {
  readonly kind: 'npc-ship' | 'station';
  readonly definitionId: number;
  readonly system: SystemDefinition;
  /** Captured uint32 at actor creation; quotes/restores never advance world RNG. */
  readonly seed: number;
  readonly authoredSupply: TradeOffer | null;
}
export interface CargoTransferContext {
  readonly side: 'buy' | 'sell';
  readonly kind: 'npc-ship' | 'station';
  readonly terms: GoodsTerms;
  /** Requested units per allocation. The validated plan reports actual total
   * tonnage when a module transfers into several matching positions. */
  readonly quantityTons: number;
  readonly cargo: CargoPods;
  /** Number of module-owned cargo positions, independent of vessel tonnage. */
  readonly slotCapacity: number;
}

export const ResourceSaleIntentSchema = z
  .object({ resourceId: CargoGoodsIdSchema, all: z.boolean() })
  .strict()
  .readonly();
export type ResourceSaleIntent = z.infer<typeof ResourceSaleIntentSchema>;
export const ResourceSaleQuoteSchema = z
  .object({
    resourceId: CargoGoodsIdSchema,
    currencyId: CargoGoodsIdSchema,
    feedback: z.string().min(1).max(160).optional(),
    quantityUnits: z.number().finite().positive().max(Number.MAX_SAFE_INTEGER),
    amount: z.number().finite().positive().max(Number.MAX_SAFE_INTEGER),
  })
  .strict()
  .readonly();
export type ResourceSaleQuote = z.infer<typeof ResourceSaleQuoteSchema>;
export interface ResourceSaleContext {
  readonly resourceId: string;
  readonly all: boolean;
  readonly resources: ResourceBalances;
  readonly system: SystemDefinition;
  /** Current population in billions, including signed evacuation results. */
  readonly populationBillions: number;
  readonly playerPosition: Position;
  readonly cameraZoom: number;
}

/** Planet purchases use resource units and leave cargo positions alone. */
export const ResourcePurchaseIntentSchema = z.object({ resourceId: CargoGoodsIdSchema }).strict().readonly();
export type ResourcePurchaseIntent = z.infer<typeof ResourcePurchaseIntentSchema>;
/** A zero transfer can carry a refusal message without spending resources. */
export const ResourcePurchaseResultSchema = z
  .object({
    resourceId: CargoGoodsIdSchema,
    currencyId: CargoGoodsIdSchema,
    quantityUnits: z.number().finite().nonnegative().max(Number.MAX_SAFE_INTEGER),
    amount: z.number().finite().nonnegative().max(Number.MAX_SAFE_INTEGER),
    notice: z.string().min(1).max(160).optional(),
    description: z.string().min(1).max(500).optional(),
  })
  .strict()
  .readonly();
export type ResourcePurchaseResult = z.infer<typeof ResourcePurchaseResultSchema>;
export interface ResourcePurchaseContext extends Omit<ResourceSaleContext, 'all'> {
  readonly vessel: ShipDefinition;
}
