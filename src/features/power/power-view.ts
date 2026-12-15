/** Read-only allocation projection; absent capability produces no view. */
import type { WorldState } from '../../simulation/model/world-state';

export type PowerAllocationView = Readonly<Record<string, number>>;

export function selectPowerAllocation(world: WorldState | null): PowerAllocationView | null {
  return world?.powerAllocation ?? null;
}
