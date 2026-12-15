import { z } from 'zod';
import { devFreeze } from '../../simulation/dev-checks';
import { commitWorld } from '../../simulation/model/world-schema';
import { selectPlayerEntity, type WorldState } from '../../simulation/model/world-state';
import { CargoPodSchema, MAX_CARGO_SLOT_CAPACITY, type CargoPods } from './cargo-state';

export const CargoDiscardIntentSchema = z
  .object({
    slots: z.array(CargoPodSchema.unwrap().shape.slot).min(1).max(MAX_CARGO_SLOT_CAPACITY).readonly(),
  })
  .strict()
  .readonly();
export type CargoDiscardIntent = z.infer<typeof CargoDiscardIntentSchema>;
export interface CargoDiscardFacts {
  readonly cargo: CargoPods;
  readonly slots: readonly number[];
}
export interface CargoDiscardResult {
  readonly world: WorldState;
}

/** Remove whole positions, including any delivery obligation. No payment or
 * progression is earned by losing cargo. Reject the entire request first. */
export function discardCargo(
  world: WorldState,
  positionLimit: number,
  input: CargoDiscardIntent
): CargoDiscardResult | null {
  const parsed = CargoDiscardIntentSchema.safeParse(input);
  if (!parsed.success || world.status !== 'active') return null;
  const { slots } = parsed.data;
  if (!Number.isInteger(positionLimit) || positionLimit < 1 || positionLimit > MAX_CARGO_SLOT_CAPACITY) return null;
  if (new Set(slots).size !== slots.length || slots.some(slot => slot >= positionLimit)) return null;
  const player = selectPlayerEntity(world);
  const cargo = player.inventory.cargo.filter(pod => !slots.includes(pod.slot));
  if (cargo.length === player.inventory.cargo.length) return devFreeze({ world });
  return devFreeze({
    world: commitWorld({
      ...world,
      entities: world.entities.map(entity =>
        entity.id === player.id ? { ...player, inventory: { ...player.inventory, cargo } } : entity
      ),
    }),
  });
}
