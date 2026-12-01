/** Selected finite merchant offer; units are tons or module currency units. */
import { z } from 'zod';
import type { AppStoreState } from '../../app/app-store';
import type { GameModule } from '../../content/game-module';
import {
  NonNegativeNumberSchema,
  PositiveDefinitionIdSchema,
  RuntimeEntityIdSchema,
  SystemIdSchema,
} from '../../simulation/model/entity-components';
import { selectPlayerEntity, selectSelectedWorldTarget } from '../../simulation/model/world-state';
import { totalCargoTons } from '../cargo/cargo-quantities';
import { resolveCargoTransferEnvironment } from './cargo-transactions';
import { quotePurchase } from './trade';

const QuantitySchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const PurchaseViewSchema = z
  .object({
    merchantEntityId: RuntimeEntityIdSchema,
    merchantDefinitionId: PositiveDefinitionIdSchema,
    systemId: SystemIdSchema,
    goodsId: z.string().regex(/^[a-z][a-z0-9-]*$/),
    label: z.string().min(1),
    stockTons: QuantitySchema,
    pricePerTon: QuantitySchema.positive(),
    currencyId: z.string().regex(/^[a-z][a-z0-9-]*$/),
    cargoTons: QuantitySchema,
    cargoCapacity: NonNegativeNumberSchema,
    balance: NonNegativeNumberSchema,
    /** Simulation quotes for exactly one ton and the whole advertised stock. */
    canPurchaseOne: z.boolean(),
    canPurchaseStock: z.boolean(),
  })
  .strict()
  .readonly();
export type PurchaseView = z.infer<typeof PurchaseViewSchema>;

/** Flat scalars let shallow subscribers ignore movement, durability and the clock. */
export function selectPurchaseView(state: AppStoreState, gameModule: GameModule): PurchaseView | null {
  const world = state.world;
  if (!world || world.status !== 'active') return null;
  const merchant = selectSelectedWorldTarget(world);
  if (!merchant || merchant.kind !== 'npc-ship' || !merchant.tradeOffer) return null;
  const player = selectPlayerEntity(world);
  const vessel = gameModule.catalog.getShipDefinition(player.definitionId);
  if (!vessel) throw new Error('Active purchase vessel definition is unavailable.');
  const offer = merchant.tradeOffer;
  const environment = resolveCargoTransferEnvironment(gameModule);
  return Object.freeze({
    merchantEntityId: merchant.id,
    merchantDefinitionId: merchant.definitionId,
    systemId: merchant.location.systemId,
    goodsId: offer.goodsId,
    label: offer.label,
    stockTons: offer.stockTons,
    pricePerTon: offer.pricePerTon,
    currencyId: offer.currencyId,
    cargoTons: totalCargoTons(player.inventory.cargo),
    cargoCapacity: vessel.cargoCapacity,
    balance: player.inventory.resources[offer.currencyId] ?? 0,
    canPurchaseOne: quotePurchase(world, vessel, 1, environment) !== null,
    canPurchaseStock: quotePurchase(world, vessel, offer.stockTons, environment) !== null,
  });
}
