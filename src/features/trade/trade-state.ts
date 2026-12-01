/** Merchant terms saved with the actor so restoring a visit keeps its market. */
import { z } from 'zod';
import { UInt32Schema } from '../../random/seeded-random';
import { CargoGoodsIdSchema, CargoQuantitySchema } from '../cargo/cargo-state';

export const GoodsTermsSchema = z
  .object({
    goodsId: CargoGoodsIdSchema,
    label: z.string().min(1),
    pricePerTon: CargoQuantitySchema,
    currencyId: CargoGoodsIdSchema,
  })
  .strict()
  .readonly();
export type GoodsTerms = z.infer<typeof GoodsTermsSchema>;

/** The offer survives depletion so the merchant can still display zero stock. */
export const TradeOfferSchema = GoodsTermsSchema.unwrap()
  .extend({
    stockTons: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  })
  .strict()
  .readonly();
export type TradeOffer = z.infer<typeof TradeOfferSchema>;

export const TradeDemandSchema = GoodsTermsSchema.unwrap()
  .extend({ advertisedTons: CargoQuantitySchema })
  .strict()
  .readonly();
export const StationCommodityMarketSchema = z
  .object({ seed: UInt32Schema, rows: z.array(GoodsTermsSchema).min(1).max(32).readonly() })
  .strict()
  .readonly();
