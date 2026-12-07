import { describe, expect, it, vi } from 'vitest';
import {
  acceptContract,
  negotiateContract,
  quoteContractAcceptance,
  transportToSurface,
} from '../../src/features/missions/missions';
import { initializeVisitMissions } from '../../src/features/missions/visit-missions';
import { nextRandomUnit } from '../../src/random/seeded-random';
import { applyStandingDelta } from '../../src/simulation/model/lifecycle-state';
import { parseWorldState, selectPlayerEntity } from '../../src/simulation/model/world-state';
import { missionSession, withCargo } from '../fixtures/missions';

describe('contract acceptance', () => {
  it('clamps whole tons, fixes linear pay, removes the offer and allocates the first empty slot', () => {
    const { game, world, ref } = missionSession();
    const loaded = withCargo(world, [{ slot: 1, goodsId: 'copper-filament', tons: 10 }]);
    const next = acceptContract(loaded, game, ref());
    expect(selectPlayerEntity(next).inventory.cargo[0]).toEqual({
      slot: 0,
      goodsId: 'survey-crystals',
      tons: 2,
      contract: { destinationSystemId: 3, payout: 6 },
    });
    expect(next.missions!.planetOffer).toBeNull();
    expect(next.randomState).toBe(world.randomState);
    expect(acceptContract(next, game, ref())).toBe(next);
  });
  it('refuses zero capacity with policy wording and exact world identity', () => {
    const { game, world, ref } = missionSession();
    const full = withCargo(world, [{ slot: 0, goodsId: 'copper-filament', tons: 12 }]);
    expect(quoteContractAcceptance(full, game, ref())).toEqual({ refusal: 'Make room for the survey shipment.' });
    expect(acceptContract(full, game, ref())).toBe(full);
  });
  it('refuses exhausted positions even with spare tonnage', () => {
    const { game, world, ref } = missionSession();
    const full = withCargo(
      world,
      Array.from({ length: 10 }, (_, slot) => ({ slot, goodsId: 'copper-filament', tons: 1 }))
    );
    expect(acceptContract(full, game, ref())).toBe(full);
  });
  it('rejects a policy that invents tons and validates unsafe payouts', () => {
    const first = missionSession({ quoteContractAcceptance: () => ({ tons: 7, payout: 4 }) });
    expect(acceptContract(first.world, first.game, first.ref())).toBe(first.world);
    const second = missionSession({
      quoteContractAcceptance: () => ({ tons: 6, payout: Number.MAX_SAFE_INTEGER + 1 }),
    });
    expect(() => acceptContract(second.world, second.game, second.ref())).toThrow();
  });
  it('rejects stale system, seed and visit identity without mutation', () => {
    const { world, game, ref } = missionSession();
    [{ systemId: 4 }, { seed: (ref().seed + 1) >>> 0 }, { visitEntityId: 'entity-999' }].forEach(override => {
      expect(acceptContract(world, game, { ...ref(), ...override })).toBe(world);
    });
  });
});

describe('station negotiation', () => {
  it('awards progression first then draws from the visit stream exactly once', () => {
    const progression = vi.fn(event => ({
      delta: { experience: { fieldcraft: 1 }, tallies: {} },
      randomState: nextRandomUnit(event.randomState).state,
    }));
    const negotiation = vi.fn(context => {
      expect(context.progression!.experience.fieldcraft).toBe(1);
      return {
        success: true,
        basePayPerTon: context.offer.basePayPerTon + 2,
        randomState: nextRandomUnit(context.randomState).state,
      };
    });
    const { world, game, ref } = missionSession(
      { resolveContractNegotiation: negotiation },
      { resolveProgression: progression }
    );
    const next = negotiateContract(world, game, ref('station'));
    expect(negotiation.mock.calls[0]![0].randomState).toBe(world.randomState);
    expect(next.randomState).toBe(nextRandomUnit(world.randomState).state);
    expect(next.progression!.randomState).toBe(nextRandomUnit(world.progression!.randomState).state);
    expect(next.missions!.stationOffers[ref('station').stationId!]!.negotiated).toBe(true);
    expect(negotiateContract(next, game, ref('station'))).toBe(next);
    expect(progression).toHaveBeenCalledTimes(1);
    expect(negotiation).toHaveBeenCalledTimes(1);
  });
  it('failure removes only the originating offer and cannot be retried', () => {
    const { world, game, ref } = missionSession({
      resolveContractNegotiation: ({ offer, randomState }) => ({
        success: false,
        basePayPerTon: offer.basePayPerTon,
        randomState: nextRandomUnit(randomState).state,
      }),
    });
    const next = negotiateContract(world, game, ref('station'));
    expect(next.missions!.stationOffers[ref('station').stationId!]).toBeNull();
    expect(next.missions!.planetOffer).toEqual(world.missions!.planetOffer);
    expect(negotiateContract(next, game, ref('station'))).toBe(next);
  });
  it('never negotiates a planet offer', () => {
    const { world, game, ref } = missionSession();
    expect(negotiateContract(world, game, ref())).toBe(world);
  });
});

describe('surface ordering and rewards', () => {
  it.each([0, 9])('delivers position %i once and credits the exact fixed payment', slot => {
    const surface = vi.fn();
    const { world, game } = missionSession({ resolveSurfaceMission: surface });
    const loaded = withCargo(world, [
      { slot, goodsId: 'survey-crystals', tons: 2, contract: { destinationSystemId: 3, payout: 17 } },
    ]);
    const balance = selectPlayerEntity(world).inventory.resources.credits!;
    const next = transportToSurface(loaded, game);
    expect(selectPlayerEntity(next).inventory.resources.credits).toBe(balance + 17);
    expect(selectPlayerEntity(next).inventory.cargo).toEqual([]);
    expect(next.missions!.surfaceMissionIndex).toBe(1);
    expect(surface).not.toHaveBeenCalled();
  });
  it('delivers the lowest matching position, never ordinary cargo or the wrong destination', () => {
    const { world, game } = missionSession();
    const loaded = withCargo(world, [
      { slot: 0, goodsId: 'survey-crystals', tons: 1 },
      { slot: 1, goodsId: 'survey-crystals', tons: 1, contract: { destinationSystemId: 4, payout: 100 } },
      ...[2, 9].map(slot => ({
        slot,
        goodsId: 'survey-crystals',
        tons: 1,
        contract: { destinationSystemId: 3, payout: slot },
      })),
    ]);
    const first = transportToSurface(loaded, game);
    expect(selectPlayerEntity(first).inventory.cargo.map(pod => pod.slot)).toEqual([0, 1, 9]);
    const second = transportToSurface(first, game);
    expect(selectPlayerEntity(second).inventory.cargo.map(pod => pod.slot)).toEqual([0, 1]);
    const third = transportToSurface(second, game);
    expect(selectPlayerEntity(third).inventory.resources).toEqual(selectPlayerEntity(second).inventory.resources);
  });
  it('pays at an unpopulated destination, then has no surface effect', () => {
    const { world, game } = missionSession({}, {}, 0);
    const loaded = withCargo(world, [
      { slot: 9, goodsId: 'survey-crystals', tons: 1, contract: { destinationSystemId: 3, payout: 9 } },
    ]);
    const paid = transportToSurface(loaded, game);
    expect(selectPlayerEntity(paid).inventory.resources.credits).toBe(
      selectPlayerEntity(world).inventory.resources.credits! + 9
    );
    expect(transportToSurface(paid, game)).toBe(paid);
  });
  it('consumes the surface index then repeatedly uses fallback without standing/experience rewards', () => {
    const resolve = vi.fn(({ missionIndex }) => ({
      message: `Survey ${missionIndex}`,
      standingDelta: missionIndex === 0 ? 0 : 1,
    }));
    const progression = vi.fn(event =>
      event.kind === 'surface-mission' && event.standingDelta !== 0
        ? { delta: { experience: { fieldcraft: 1 }, tallies: {} }, randomState: event.randomState }
        : null
    );
    const { world, game } = missionSession({ resolveSurfaceMission: resolve }, { resolveProgression: progression });
    const next = transportToSurface(world, game),
      fallback = transportToSurface(next, game);
    expect(resolve.mock.calls.map(([context]) => context.missionIndex)).toEqual([1, 0]);
    expect(next.missions!.surfaceMissionIndex).toBe(0);
    expect(next.lifecycle.systemStanding).toEqual(
      world.lifecycle.systemStanding.map(entry => (entry.systemId === 3 ? { ...entry, value: entry.value + 1 } : entry))
    );
    expect(fallback.lifecycle.systemStanding).toEqual(next.lifecycle.systemStanding);
    expect(fallback.progression).toEqual(next.progression);
    expect(selectPlayerEntity(fallback).feedback.notice!.sequence).toBe(
      selectPlayerEntity(next).feedback.notice!.sequence + 1
    );
  });
  it('emits accept, delivery and surface progression events once per accepted operation', () => {
    const events = vi.fn(() => null);
    const { world, game, ref } = missionSession({}, { resolveProgression: events });
    const accepted = acceptContract(world, game, ref());
    expect(acceptContract(accepted, game, ref())).toBe(accepted);
    const paid = transportToSurface(accepted, game);
    transportToSurface(paid, game);
    expect(events.mock.calls.map(call => (call as unknown as [{ kind: string }])[0].kind)).toEqual([
      'contract-accept',
      'contract-delivery',
      'surface-mission',
    ]);
  });
  it('requires policy surface reachability and retains world on refusal', () => {
    const { world, game } = missionSession({}, { transport: { canReachSurface: () => false } });
    expect(transportToSurface(world, game)).toBe(world);
  });
  it('aborts invalid standing without changing the original pending index', () => {
    const { world, game } = missionSession({
      resolveSurfaceMission: () => ({ message: 'Broken policy', standingDelta: Infinity }),
    });
    expect(() => transportToSurface(world, game)).toThrow();
    expect(world.missions!.surfaceMissionIndex).toBe(1);
    expect(() => applyStandingDelta(world.lifecycle.systemStanding, 999, 1)).toThrow();
  });
  it('initializes only once per visit', () => {
    const { world, game } = missionSession();
    expect(initializeVisitMissions(world, game)).toBe(world);
  });
  it('has no mission effect for a module without the capability', () => {
    const { world, game, ref } = missionSession();
    const neutral = { ...game, rules: { ...game.rules, missions: undefined } };
    expect(acceptContract(world, neutral, ref())).toBe(world);
    expect(negotiateContract(world, neutral, ref('station'))).toBe(world);
    expect(transportToSurface(world, neutral)).toBe(world);
    expect(initializeVisitMissions(parseWorldState({ ...world, missions: null }), neutral).missions).toBeNull();
  });
});
