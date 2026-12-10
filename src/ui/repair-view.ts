/** Adapt authoritative repair and spatial facts into narrow frozen UI views. */
import type { AppStoreState } from '../app/app-store';
import type { GameModule } from '../content/game-module';
import { devFreeze } from '../simulation/dev-checks';
import { quotePlayerRepair } from '../simulation/features/repair';
import { selectPlayerEntity } from '../simulation/model/world-state';

/** Payable repair facts only. Eligibility and prices remain simulation policy. */
export interface RepairView {
  readonly repairing: boolean;
  readonly hull: number;
  readonly shields: number;
  readonly resourceId: string | null;
  readonly cost: number | null;
}

/** Shallow comparison ignores unrelated publications and retained quote objects. */
export function selectRepairView(state: AppStoreState, gameModule: GameModule): RepairView | null {
  const world = state.world;
  if (!world || world.status !== 'active') return null;
  const player = selectPlayerEntity(world);
  const vessel = gameModule.catalog.getShipDefinition(player.definitionId);
  const system = gameModule.definition.systems.find(candidate => candidate.id === player.location.systemId);
  if (!vessel || !system) throw new Error('Active repair definitions are unavailable.');
  // Both quote fields come from the same offer, which is absent during repair.
  const offer = quotePlayerRepair(world, { vessel, system, rules: gameModule.rules });
  return devFreeze({
    repairing: player.condition.repairing,
    hull: player.condition.hull,
    shields: player.condition.shields,
    resourceId: offer?.resourceId ?? null,
    cost: offer?.cost ?? null,
  });
}
