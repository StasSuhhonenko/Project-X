import { describe, expect, it, vi } from 'vitest';
import { discardCargo, type CargoDiscardFacts } from '../../src/features/cargo/cargo-discard';
import { createCargoDiscardIntent } from '../../src/features/cargo/cargo-intent';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { missionSession, withCargo } from '../fixtures/missions';

describe('whole-position cargo discard', () => {
  it('removes selected positions and contracts without money, mission, progression or random changes', () => {
    const { world } = missionSession();
    const loaded = withCargo(world, [
      { slot: 0, goodsId: 'survey-crystals', tons: 2, contract: { destinationSystemId: 3, payout: 11 } },
      { slot: 2, goodsId: 'survey-crystals', tons: 1 },
    ]);
    const result = discardCargo(loaded, 10, { slots: [0] })!;
    expect(selectPlayerEntity(result.world).inventory.cargo).toEqual([selectPlayerEntity(loaded).inventory.cargo[1]]);
    const before = selectPlayerEntity(loaded);
    const after = selectPlayerEntity(result.world);
    expect(Object.isFrozen(result.world)).toBe(true);
    expect(Object.isFrozen(result.world.entities)).toBe(true);
    expect(Object.isFrozen(after)).toBe(true);
    expect(Object.isFrozen(after.inventory)).toBe(true);
    expect(Object.isFrozen(after.inventory.cargo)).toBe(true);
    expect(after).toEqual({ ...before, inventory: { ...before.inventory, cargo: [before.inventory.cargo[1]] } });
    expect({ ...result.world, entities: loaded.entities }).toEqual(loaded);
    expect(before.inventory.cargo).toHaveLength(2);
  });
  it('discards all positions, while absent positions preserve identity', () => {
    const { world } = missionSession();
    const loaded = withCargo(world, [{ slot: 2, goodsId: 'survey-crystals', tons: 1 }]);
    expect(discardCargo(loaded, 10, { slots: [0] })!.world).toBe(loaded);
    const result = discardCargo(loaded, 10, { slots: Array.from({ length: 10 }, (_, slot) => slot) })!;
    expect(selectPlayerEntity(result.world).inventory.cargo).toEqual([]);
  });
  it('checks a changed world before returning it', () => {
    const { world } = missionSession();
    const loaded = withCargo(world, [{ slot: 2, goodsId: 'survey-crystals', tons: 1 }]);
    expect(() => discardCargo({ ...loaded, tick: -1 }, 10, { slots: [2] })).toThrow();
    expect(discardCargo(loaded, 10, { slots: [0] })!.world).toBe(loaded);
  });
  it.each([[], [-1], [10], [0.5], [0, 0], [NaN]].map(slots => ({ slots })))(
    'rejects invalid slots $slots atomically',
    ({ slots }) => {
      const { world } = missionSession();
      expect(discardCargo(world, 10, { slots })).toBeNull();
    }
  );
  it('rejects invalid limits and terminal worlds', () => {
    const { world } = missionSession();
    [0, 129, 1.5, NaN].forEach(limit => expect(discardCargo(world, limit, { slots: [0] })).toBeNull());
    expect(discardCargo({ ...world, status: 'player-destroyed' }, 10, { slots: [0] })).toBeNull();
  });
  it('works without an effect policy and invalidates callbacks after restore', () => {
    const { store } = missionSession();
    const intent = createCargoDiscardIntent(store, store.getState().sessionRevision);
    expect(intent({ slots: [0] })).toEqual({ effect: false });
    const save = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(save);
    expect(intent({ slots: [0] })).toBeNull();
  });
  it('blocks discard during a pending trip and rejects a callback from the previous visit', () => {
    const { store } = missionSession();
    const intent = createCargoDiscardIntent(store, store.getState().sessionRevision);
    store.getState().selectDestination({ destinationSystemId: 2 });
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(arrival).not.toBeNull();
    expect(store.getState().discardCargo({ slots: [0] })).toBeNull();
    store.getState().finishTravel(arrival);
    expect(intent({ slots: [0] })).toBeNull();
    expect(createCargoDiscardIntent(store, store.getState().sessionRevision)({ slots: [0] })).toEqual({
      effect: false,
    });
  });
  it('evaluates optional effects on pre-discard cargo and rejects malformed policy output before publication', () => {
    const effect = vi.fn((_facts: CargoDiscardFacts) => true);
    const { store } = missionSession({}, { cargoDiscardEffect: effect });
    store.getState().acceptContract({
      systemId: 3,
      seed: store.getState().world!.missions!.seed,
      visitEntityId: store.getState().world!.missions!.visitEntityId,
      kind: 'planet',
      stationId: null,
    });
    const before = store.getState().world!;
    expect(store.getState().discardCargo({ slots: [0] })).toEqual({ effect: true });
    expect(effect.mock.calls[0]?.[0]).toEqual({ cargo: selectPlayerEntity(before).inventory.cargo, slots: [0] });
    ['yes', null, undefined].forEach(value => {
      const malformed = missionSession({}, { cargoDiscardEffect: () => value as unknown as boolean }).store;
      const unchanged = malformed.getState().world;
      expect(() => malformed.getState().discardCargo({ slots: [0] })).toThrow();
      expect(malformed.getState().world).toBe(unchanged);
    });
  });
});
