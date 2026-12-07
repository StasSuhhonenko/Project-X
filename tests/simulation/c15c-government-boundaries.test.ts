import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { assignSystemGovernments, selectSystemGovernments } from '../../src/features/governments/governments';
import { selectRouteView } from '../../src/features/travel/route-view';
import { createSaveSnapshot, parseSaveSnapshot } from '../../src/persistence/save-snapshot';
import type { GameRules } from '../../src/simulation/contracts/game-rules';
import { VesselPurchaseApprovalSchema } from '../../src/simulation/contracts/vessel-purchase';
import { VesselReplacementSchema } from '../../src/simulation/contracts/vessel-replacement';
import { submitTextCommand } from '../../src/simulation/features/text-command';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { createGovernmentFixture, surveyGovernments } from '../fixtures/governments-module';

describe('shared vessel reset boundary', () => {
  const replacement = {
    vesselDefinitionId: 3,
    energy: 24,
    rotationDegrees: 15,
    motion: { speedPerFrame: 0, flightMode: 'impulse' },
    refill: { resourceId: 'fuel', units: 1.25 },
  };

  it('accepts fractional resource balances and defaults cloak reset consistently for purchases and rewards', () => {
    const reward = VesselReplacementSchema.parse(replacement);
    const { vesselDefinitionId: _vessel, ...shared } = replacement;
    const purchase = VesselPurchaseApprovalSchema.parse({
      ...shared,
      resourceId: 'credits',
      cost: 10,
      minimumBalance: 10,
      notice: null,
    });
    expect(reward.refill?.units).toBe(1.25);
    expect(purchase.refill).toEqual(reward.refill);
    expect(reward.resetCloak).toBe(false);
    expect(purchase.resetCloak).toBe(false);
    expect(VesselReplacementSchema.parse({ ...replacement, resetCloak: true }).resetCloak).toBe(true);
  });

  it.each([-1, NaN, Infinity, -Infinity])('rejects invalid refill units %s', units => {
    expect(() => VesselReplacementSchema.parse({ ...replacement, refill: { resourceId: 'fuel', units } })).toThrow();
  });
});

function setup(result: unknown = {}) {
  const base = createGovernmentFixture();
  const policy = vi.fn(() => result) as unknown as NonNullable<GameRules['resolveTextCommand']>;
  const game = createGameModule(base.definition, { ...base.rules, resolveTextCommand: policy });
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  return { game, store, policy, world: store.getState().world! };
}

describe('government-only system boundaries', () => {
  it.each([
    [{ id: 1, governmentId: 71, opposingGovernmentId: null }],
    [
      { id: 73, governmentId: 71, opposingGovernmentId: null },
      { id: 73, governmentId: null, opposingGovernmentId: null },
    ],
    [{ id: 73, governmentId: 999, opposingGovernmentId: null }],
    [{ id: 73, governmentId: null, opposingGovernmentId: 999 }],
    [{ id: 0, governmentId: null, opposingGovernmentId: null }],
    [{ id: 73, governmentId: 0, opposingGovernmentId: null }],
  ])('rejects invalid activation slots %j', (...additionalSystems) => {
    const { game } = setup();
    expect(() =>
      createGameModule(game.definition, {
        ...game.rules,
        governments: { ...surveyGovernments, additionalSystems },
      })
    ).toThrow();
  });

  it('uses additional defaults, merges and canonicalises overrides, and restores them without spatial rights', () => {
    const { game, store, world } = setup();
    const slot = game.rules.governments!.additionalSystems![0]!;
    expect(Object.isFrozen(slot)).toBe(true);
    expect(selectSystemGovernments(world, slot)).toEqual({ governmentId: 71, opposingGovernmentId: null });
    const changed = assignSystemGovernments(world, game, [{ systemId: 73, governmentId: null, classificationId: 202 }]);
    expect(selectSystemGovernments(changed, slot).governmentId).toBeNull();
    const reset = assignSystemGovernments(changed, game, [{ systemId: 73, governmentId: 71 }]);
    expect(reset.governments?.find(row => row.systemId === 73)).toEqual({ systemId: 73, classificationId: 202 });
    expect(
      parseSaveSnapshot(JSON.parse(JSON.stringify(createSaveSnapshot(changed, 'surveyor', game))), game).world
    ).toEqual(changed);
    expect(changed.production).toEqual(world.production);
    expect(changed.entities).toEqual(world.entities);
    expect(game.definition.systems.some(row => row.id === 73)).toBe(false);
    expect(selectRouteView(store.getState(), game)?.destinations.some(row => row.systemId === 73)).toBe(false);
    expect(() => store.getState().selectDestination({ destinationSystemId: 73 })).toThrow('Unknown destination');
    expect(store.getState().world?.selectedDestinationSystemId).toBeNull();
    const saved = createSaveSnapshot(world, 'surveyor', game);
    expect(() =>
      parseSaveSnapshot(
        { ...saved, world: { ...saved.world, governments: [{ systemId: 73, governmentId: 71 }] } },
        game
      )
    ).toThrow('defaults');
  });

  it('publishes government-only writes once and supplies sorted frozen current facts', () => {
    const { game, store, world, policy } = setup({ governments: [{ systemId: 73, governmentId: 2 }] });
    const listener = vi.fn();
    store.subscribe(listener);
    expect(store.getState().submitTextCommand({ text: 'charter' })).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    const context = vi.mocked(policy).mock.calls[0]![0];
    expect(context.systems?.map(row => row.systemId)).toEqual([1, 2, 3, 4, 73]);
    expect(context.systems?.find(row => row.systemId === 73)).toEqual({
      systemId: 73,
      governmentId: 71,
      opposingGovernmentId: null,
      classificationId: null,
      standing: 0,
    });
    expect(Object.isFrozen(context.systems)).toBe(true);
    expect(context.systems?.every(Object.isFrozen)).toBe(true);
    const next = store.getState().world!;
    expect(next.randomState).toBe(world.randomState);
    expect(selectPlayerEntity(next)).toEqual(selectPlayerEntity(world));
    expect(submitTextCommand(next, game, { text: 'charter' })).toEqual({ world: next, changed: false });
  });

  it.each([
    [{ systemId: 73, governmentId: 999 }],
    [{ systemId: 73, classificationId: 999 }],
    [{ systemId: 74, governmentId: 2 }],
    [
      { systemId: 73, governmentId: 2 },
      { systemId: 73, governmentId: null },
    ],
  ])('rejects all writes when a government batch is invalid %j', (...governments) => {
    const { game, world } = setup({
      resources: { credits: 500 },
      standing: [{ systemId: 73, value: 110 }],
      governments,
    });
    const result = submitTextCommand(world, game, { text: 'charter' });
    expect(result.world).toBe(world);
    expect(result.changed).toBe(false);
  });

  it('refuses nonempty writes without the capability and omits scan facts', () => {
    const { game: base } = setup();
    const policy = vi.fn<NonNullable<GameRules['resolveTextCommand']>>(() => ({
      resources: {},
      experience: {},
      standing: [],
      governments: [{ systemId: 1, governmentId: 2 }],
    }));
    const game = createGameModule(base.definition, {
      ...base.rules,
      governments: undefined,
      resolveTextCommand: policy,
    });
    const store = createAppStore(game);
    store.getState().startGame('surveyor');
    const world = store.getState().world!;
    expect(submitTextCommand(world, game, { text: 'charter' }).world).toBe(world);
    expect(policy.mock.calls[0]?.[0]).not.toHaveProperty('systems');
  });
});
