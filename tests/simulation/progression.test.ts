/** Independent content exercises atomic progression and dedicated randomness. */
import { describe, expect, it, vi } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { nextRandomUnit } from '../../src/random/seeded-random';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import type { GameRules } from '../../src/simulation/contracts/game-rules';
import type { ProgressionEvent } from '../../src/simulation/contracts/progression-rules';
import { resolveProgression } from '../../src/simulation/features/progression';
import { applyProgressionDelta, selectProgression } from '../../src/simulation/model/progression-state';
import { parseWorldState, selectPlayerEntity } from '../../src/simulation/model/world-state';
import { rules } from '../fixtures/quiet-demo-rules';

const game = createGameModule(demo, rules);
function setup(overrides: Partial<GameRules> = {}, content = demo, startId = 'surveyor') {
  const module = createGameModule(content, { ...rules, ...overrides });
  const store = createAppStore(module);
  store.getState().startGame(startId);
  return { store, module };
}
const increment = (event: ProgressionEvent) => ({
  delta: { experience: { pathfinding: 1 }, tallies: { journeys: 1 } },
  randomState: nextRandomUnit(event.randomState).state,
});

describe('validated progression operation', () => {
  it.each([-1, NaN, Infinity, -Infinity])('rejects invalid increments %s atomically', value => {
    const { store } = setup();
    const world = store.getState().world!;
    expect(() =>
      applyProgressionDelta(world, { experience: { pathfinding: value }, tallies: {} }, game.definition.progression)
    ).toThrow();
    expect(world.progression!.experience.pathfinding).toBe(0);
  });
  it.each(['experience', 'tallies'] as const)('rejects undeclared %s IDs', key => {
    const world = setup().store.getState().world!;
    expect(() =>
      applyProgressionDelta(world, { experience: {}, tallies: {}, [key]: { forged: 1 } }, game.definition.progression)
    ).toThrow('Undeclared');
  });
  it('rejects overflow, preserves empty deltas and exposes frozen views', () => {
    const world = setup().store.getState().world!;
    expect(applyProgressionDelta(world, { experience: {}, tallies: {} }, game.definition.progression)).toBe(world);
    const maximum = applyProgressionDelta(
      world,
      { experience: { pathfinding: Number.MAX_VALUE }, tallies: {} },
      game.definition.progression
    );
    expect(() =>
      applyProgressionDelta(
        maximum,
        { experience: { pathfinding: Number.MAX_VALUE }, tallies: {} },
        game.definition.progression
      )
    ).toThrow();
    expect(Object.isFrozen(selectProgression(maximum))).toBe(true);
    expect(Object.isFrozen(selectProgression(maximum)!.experience)).toBe(true);
  });
  it('retains the input reference on a null policy result and with absent capability/content', () => {
    const world = setup().store.getState().world!;
    const policy = vi.fn(() => null);
    expect(
      resolveProgression(world, { ...rules, resolveProgression: policy }, game.definition.progression, {
        kind: 'repair-start',
      })
    ).toBe(world);
    expect(policy).toHaveBeenCalledOnce();
    expect(
      resolveProgression(world, { ...rules, resolveProgression: policy }, undefined, { kind: 'repair-start' })
    ).toBe(world);
    expect(policy).toHaveBeenCalledOnce();
    const { resolveProgression: _policy, ...without } = rules;
    expect(resolveProgression(world, without, game.definition.progression, { kind: 'repair-start' })).toBe(world);
  });
  it('seeds without changing the existing world stream', () => {
    const withProgression = setup().store.getState().world!;
    const content = structuredClone(demo);
    delete (content as Partial<typeof demo>).progression;
    const without = setup({}, content).store.getState().world!;
    expect(without.progression).toBeNull();
    expect(withProgression.randomState).toBe(without.randomState);
    expect(withProgression.progression!.randomState).toBe(0x9e3779b9);
    expect({ ...withProgression, progression: null }).toEqual(without);
  });
  it.each([-1, NaN, Infinity, 0x100000000])('rejects invalid policy random state %s', randomState => {
    const world = setup().store.getState().world!;
    expect(() =>
      resolveProgression(
        world,
        {
          ...rules,
          resolveProgression: () => ({ delta: { experience: {}, tallies: {} }, randomState }),
        },
        game.definition.progression,
        { kind: 'repair-start' }
      )
    ).toThrow();
    expect(world.progression!.tallies.journeys).toBe(0);
  });
  it('retains a validated random-state-only policy result', () => {
    const world = setup().store.getState().world!;
    const step = nextRandomUnit(world.progression!.randomState);
    const result = resolveProgression(
      world,
      {
        ...rules,
        resolveProgression: () => ({ delta: { experience: {}, tallies: {} }, randomState: step.state }),
      },
      game.definition.progression,
      { kind: 'repair-start' }
    );
    expect(result.progression!.randomState).toBe(step.state);
    expect(result.progression!.experience).toEqual(world.progression!.experience);
    expect(result.randomState).toBe(world.randomState);
    expect(Object.isFrozen(result.progression)).toBe(true);
  });
});

describe('progression host publication', () => {
  it('publishes travel and progression together, and draws only on accepted events', () => {
    const policy = vi.fn(increment);
    const { store } = setup({ resolveProgression: policy });
    const initial = store.getState().world!;
    store.getState().travelToSelectedDestination();
    expect(policy).not.toHaveBeenCalled();
    store.getState().selectDestination({ destinationSystemId: 2 });
    const publications: number[] = [];
    const stop = store.subscribe(state => {
      publications.push(selectPlayerEntity(state.world!).location.systemId);
      expect(state.world!.progression!.experience.pathfinding).toBe(1);
    });
    const arrival = store.getState().travelToSelectedDestination()!;
    stop();
    expect(publications).toEqual([2]);
    expect(arrival.missions!.seed).toBe(initial.randomState);
    expect(arrival.randomState).toBe(nextRandomUnit(initial.randomState).state);
    expect(arrival.progression!.randomState).toBe(nextRandomUnit(initial.progression!.randomState).state);
    const event = policy.mock.calls[0]![0];
    expect(event).toMatchObject({ kind: 'travel-departure', originSystemId: 1, destinationSystemId: 2 });
    expect(Object.isFrozen(event)).toBe(true);
    expect(Object.isFrozen(event.progression.experience)).toBe(true);
  });
  it('does not call policy on a refused departure or repair', () => {
    const policy = vi.fn(increment);
    const { store } = setup({ resolveProgression: policy, canDepart: () => false });
    store.getState().selectDestination({ destinationSystemId: 2 });
    const world = store.getState().world!;
    store.getState().travelToSelectedDestination();
    store.getState().beginRepair();
    expect(store.getState().world).toBe(world);
    expect(policy).not.toHaveBeenCalled();
  });
  it('publishes paid repair and progression once, with repeat starts refused', () => {
    const content = structuredClone(demo);
    content.starts[0]!.player.hull = 70;
    const policy = vi.fn(increment);
    const { store } = setup({ resolveProgression: policy }, content);
    const before = store.getState().world!;
    const observer = vi.fn(() => {
      const world = store.getState().world!;
      expect(selectPlayerEntity(world).condition.repairing).toBe(true);
      expect(world.progression!.tallies.journeys).toBe(1);
    });
    const stop = store.subscribe(observer);
    store.getState().beginRepair();
    store.getState().beginRepair();
    stop();
    expect(observer).toHaveBeenCalledOnce();
    expect(policy).toHaveBeenCalledOnce();
    expect(policy.mock.calls[0]![0].kind).toBe('repair-start');
    expect(selectPlayerEntity(store.getState().world!).inventory.resources.credits).toBeLessThan(
      selectPlayerEntity(before).inventory.resources.credits!
    );
  });
  it.each([false, true])('counts accepted shots only with equipped=%s', equipped => {
    const content = structuredClone(demo);
    if (!equipped) {
      delete (content as Partial<typeof demo>).equipment;
      content.systems.forEach(system =>
        system.stations.forEach(station => {
          delete (station as { equipmentOffers?: unknown }).equipmentOffers;
        })
      );
    }
    content.starts[0]!.player.entityDefinitionId = 4;
    content.starts[0]!.player.systemId = 3;
    content.content.entityDefinitions.find(entity => entity.id === 4)!.startingWeaponIds = [102, null, null];
    const policy = vi.fn(increment);
    const { store } = setup(
      { resolveProgression: policy, evaluatePrimaryFire: () => ({ cooldownFramesBeforeEndOfTick: 10 }) },
      content
    );
    const saved = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot({
      ...saved,
      world: parseWorldState({
        ...saved.world,
        entities: saved.world.entities.map(entity =>
          entity.kind === 'player-ship'
            ? { ...entity, armament: { ...entity.armament, cooldownRemainingFrames: 0 } }
            : entity
        ),
      }),
    });

    store.getState().selectTarget(store.getState().world!.entities.find(entity => entity.kind === 'station')!.id);
    let publications = 0;
    const stop = store.subscribe(state => {
      publications += 1;
      expect(state.world!.progression!.experience.pathfinding).toBe(1);
      expect(selectPlayerEntity(state.world!).armament.shotSequence).toBe(1);
    });
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true });
    const accepted = store.getState().world!.progression!.randomState;
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true });
    stop();
    expect(publications).toBe(2);
    expect(policy).toHaveBeenCalledOnce();
    expect(policy.mock.calls[0]![0]).toMatchObject({
      kind: 'weapon-fire',
      channel: 'primary',
      weaponDefinitionId: 102,
    });
    expect(store.getState().world!.progression!.randomState).toBe(accepted);
  });
  it('discards travel entirely if progression policy output is invalid', () => {
    const { store } = setup({
      resolveProgression: event => ({ ...increment(event), delta: { experience: { forged: 1 }, tallies: {} } }),
    });
    store.getState().selectDestination({ destinationSystemId: 2 });
    const world = store.getState().world;
    const listener = vi.fn();
    const stop = store.subscribe(listener);
    expect(() => store.getState().travelToSelectedDestination()).toThrow();
    stop();
    expect(store.getState().world).toBe(world);
    expect(listener).not.toHaveBeenCalled();
  });
  it.each([false, true])('awards accepted special activation with equipped=%s', equipped => {
    const content = structuredClone(demo);
    if (!equipped) {
      delete (content as Partial<typeof demo>).equipment;
      content.systems.forEach(system =>
        system.stations.forEach(station => {
          delete (station as { equipmentOffers?: unknown }).equipmentOffers;
        })
      );
    }
    const policy = vi.fn(increment);
    const { store } = setup({ resolveProgression: policy }, content, 'tether-survey');
    Array.from({ length: 100 }).forEach(() => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
    store.getState().selectTarget(store.getState().world!.entities.find(entity => entity.kind === 'npc-ship')!.id);
    const before = store.getState().world!;
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true });
    expect(policy).toHaveBeenCalledOnce();
    expect(policy.mock.calls[0]![0]).toMatchObject({
      kind: 'weapon-fire',
      weaponDefinitionId: 105,
      channel: 'special',
    });
    expect(store.getState().world!.progression!.randomState).toBe(
      nextRandomUnit(before.progression!.randomState).state
    );
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true });
    expect(policy).toHaveBeenCalledOnce();
  });
  it.each([
    { energy: 20, shots: 3 },
    { energy: 4, shots: 1 },
  ])('advances the stream for $shots accepted equipped channels', ({ energy, shots }) => {
    const content = structuredClone(demo);
    content.content.entityDefinitions.find(entity => entity.id === 4)!.startingWeaponIds = [102, 102, 102];
    content.starts.find(start => start.id === 'courier')!.player.energy = energy;
    const policy = vi.fn(increment);
    const { store } = setup({ resolveProgression: policy }, content, 'courier');
    Array.from({ length: 100 }).forEach(() => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
    store.getState().selectTarget(store.getState().world!.entities.find(entity => entity.kind === 'station')!.id);
    const before = store.getState().world!;
    const observer = vi.fn(() => {
      expect(store.getState().world!.progression!.tallies.journeys).toBe(shots);
      expect(store.getState().world!.projectiles).toHaveLength(shots);
    });
    const stop = store.subscribe(observer);
    store
      .getState()
      .advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true, fireSecondary: true, fireTertiary: true });
    stop();
    expect(observer).toHaveBeenCalledOnce();
    expect(policy).toHaveBeenCalledTimes(shots);
    const expected = Array.from({ length: shots }).reduce<number>(
      state => nextRandomUnit(state).state,
      before.progression!.randomState
    );
    expect(store.getState().world!.progression!.randomState).toBe(expected);
    expect(policy.mock.calls.map(call => call[0].progression.tallies.journeys)).toEqual(
      Array.from({ length: shots }, (_, index) => index)
    );
  });
  it('unlocks the independent demo route at its exact threshold', () => {
    const world = setup().store.getState().world!;
    const context = {
      routeKind: 'map' as const,
      origin: { x: 0, y: 0 },
      destination: { x: 1, y: 1 },
      destinationSystemId: 4,
      estimate: { durationDays: 1, advanceDays: 1, fuelResourceId: 'fuel', fuelUnits: 1 },
      fuelBalance: 20,
      fuelEfficiency: 1,
    };
    const below = applyProgressionDelta(
      world,
      { experience: { pathfinding: 1.999 }, tallies: {} },
      game.definition.progression
    );
    expect(rules.canDepart({ ...context, progression: below.progression })).toBe(false);
    const exact = applyProgressionDelta(
      world,
      { experience: { pathfinding: 2 }, tallies: {} },
      game.definition.progression
    );
    expect(rules.canDepart({ ...context, progression: exact.progression })).toBe(true);
  });
  it('uses the demo gate before granting the departure award', () => {
    const { store } = setup();
    store.getState().selectDestination({ destinationSystemId: 4 });
    const refused = store.getState().world!;
    expect(store.getState().travelToSelectedDestination()).toBeNull();
    expect(store.getState().world).toBe(refused);
    store.getState().selectDestination({ destinationSystemId: 2 });
    const first = store.getState().travelToSelectedDestination()!;
    store.getState().finishTravel(first);
    expect(first.progression!.experience.pathfinding).toBe(2);
    store.getState().selectDestination({ destinationSystemId: 4 });
    const unlocked = store.getState().travelToSelectedDestination()!;
    expect(selectPlayerEntity(unlocked).location.systemId).toBe(4);
    expect(unlocked.progression!.tallies.journeys).toBe(2);
  });
});
