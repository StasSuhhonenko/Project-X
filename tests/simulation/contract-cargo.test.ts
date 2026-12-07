import { describe, expect, it } from 'vitest';
import { CargoPodsSchema, changeCargoPods } from '../../src/features/cargo/cargo-state';
import { allocateCargoPositions } from '../../src/features/trade/cargo-allocation';
import { settleCargoTrade } from '../../src/features/trade/cargo-transactions';
import { parseWorldState, selectPlayerEntity } from '../../src/simulation/model/world-state';
import { missionSession, withCargo } from '../fixtures/missions';

const contract = { destinationSystemId: 3, payout: 11 };
const cargo = CargoPodsSchema.parse([{ slot: 0, goodsId: 'survey-crystals', tons: 2, contract }]);
describe('contract metadata through cargo operations', () => {
  it('preserves fixed metadata when changing quantity or another position', () => {
    const changed = changeCargoPods(cargo, 'survey-crystals', [{ slot: 0, tons: 3 }]);
    expect(changed[0]).toEqual({ ...cargo[0], tons: 5 });
    expect(changeCargoPods(changed, 'copper-filament', [{ slot: 2, tons: 1 }])[0]).toEqual(changed[0]);
    expect(changeCargoPods(changed, 'survey-crystals', [{ slot: 0, tons: -5 }])).toEqual([]);
    expect(Object.isFrozen(changed[0]!.contract)).toBe(true);
  });
  it.each(['buy', 'sell'] as const)('excludes contract positions from %s allocation', side => {
    const plan = allocateCargoPositions(
      {
        cargo,
        side,
        kind: 'station',
        quantityTons: 1,
        slotCapacity: 10,
        terms: { goodsId: 'survey-crystals', label: 'Survey Crystals', pricePerTon: 2, currencyId: 'credits' },
      },
      { everyMatchingPosition: true, drainSale: true }
    );
    expect(plan).toEqual(side === 'sell' ? null : [{ slot: 1, tons: 1 }]);
  });
  it.each(['station', 'npc-ship'] as const)('blocks sales and buys separately through %s settlement', kind => {
    const { world, game } = missionSession();
    const actor = world.entities.find(entity => entity.kind === kind)!;
    const loaded = parseWorldState({ ...withCargo(world, cargo), selectedTargetEntityId: actor.id });
    const intent = { merchantEntityId: actor.id, systemId: 3, side: 'sell' as const, row: 0, quantityTons: 1 };
    const environment = { cargoCapacityTons: 12, slotCapacity: 10, plan: game.rules.planCargoTransfer };
    expect(settleCargoTrade(loaded, environment, intent).world).toBe(loaded);
    const bought = settleCargoTrade(loaded, environment, { ...intent, side: 'buy' }).world;
    expect(selectPlayerEntity(bought).inventory.cargo[0]).toEqual(cargo[0]);
    expect(selectPlayerEntity(bought).inventory.cargo[1]).toEqual({ slot: 1, goodsId: 'survey-crystals', tons: 1 });
  });
  it.each(['buy', 'sell'] as const)('rejects a malicious %s policy allocation into contract cargo', side => {
    const { world } = missionSession();
    const station = world.entities.find(entity => entity.kind === 'station')!;
    const loaded = parseWorldState({ ...withCargo(world, cargo), selectedTargetEntityId: station.id });
    const result = settleCargoTrade(
      loaded,
      { cargoCapacityTons: 12, slotCapacity: 10, plan: () => ({ positions: [{ slot: 0, tons: 1 }], amount: 1 }) },
      { merchantEntityId: station.id, systemId: 3, side, row: 0, quantityTons: 1 }
    );
    expect(result.refusal).toBe('positions');
    expect(result.world).toBe(loaded);
  });
});
