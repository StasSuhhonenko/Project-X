/**
 * Shared travel-arrival policy and session seeding, exercised with the demo
 * module and test-local policies (the demo omits the arrival capability).
 */
import { describe, expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import type { TravelArrivalRule } from '../../src/features/travel/travel-rules';
import { nextRandomInteger } from '../../src/random/seeded-random';
import type { GameRules } from '../../src/simulation/contracts/game-rules';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { rules as quietRules } from '../fixtures/quiet-demo-rules';

const travel = (rules: GameRules) => {
  const store = createAppStore(createGameModule(demo, rules));
  store.getState().startGame('surveyor');
  store.getState().selectDestination({ destinationSystemId: 2 });
  const before = store.getState().world!;
  return { store, before, after: store.getState().travelToSelectedDestination() };
};

/** Independent of BM1: one draw picks a side; the ship arrives moving forward. */
const sideways: TravelArrivalRule = context => {
  const draw = nextRandomInteger(context.randomState, 2);
  return {
    position: { x: context.planetPosition.x + (draw.value ? 400 : -400), y: context.planetPosition.y },
    rotationDegrees: draw.value ? 270 : 90,
    speedPerFrame: -context.maximumSpeedPerFrame / 2,
    flightMode: 'impulse',
    randomState: draw.state,
  };
};

describe('shared travel arrival', () => {
  it('keeps the authored static arrival and stream when the module omits a policy', () => {
    expect(quietRules.createTravelArrival).toBeUndefined();
    const { after } = travel(quietRules);
    const destination = demo.systems.find(system => system.id === 2)!;
    expect(selectPlayerEntity(after!)).toMatchObject({
      location: { position: destination.arrival.position, rotationDegrees: destination.arrival.rotationDegrees },
      motion: { speedPerFrame: destination.arrival.speedPerFrame, flightMode: destination.arrival.flightMode },
    });
  });

  it('applies a module policy before entry draws and carries its stream state', () => {
    const seen: number[] = [];
    const policy: TravelArrivalRule = context => {
      seen.push(context.randomState);
      return sideways(context);
    };
    const { before, after } = travel({ ...quietRules, createTravelArrival: policy });
    const player = selectPlayerEntity(after!);
    const vessel = demo.content.entityDefinitions.find(entity => entity.id === player.definitionId)!;
    expect(seen).toEqual([before.randomState]);
    expect(
      Math.abs(player.location.position.x - after!.entities.find(e => e.kind === 'planet')!.location.position.x)
    ).toBe(400);
    expect(player.motion.speedPerFrame).toBe(-(vessel as { maximumSpeedPerFrame: number }).maximumSpeedPerFrame / 2);
    // Entry draws continue from the policy's advanced state, not the pre-jump one.
    const without = travel(quietRules).after!;
    expect(after!.randomState).not.toBe(without.randomState);
  });

  it('rejects an invalid policy answer without publishing a world', () => {
    const backwards: TravelArrivalRule = context => ({ ...sideways(context), speedPerFrame: 3 });
    const store = createAppStore(createGameModule(demo, { ...quietRules, createTravelArrival: backwards }));
    store.getState().startGame('surveyor');
    store.getState().selectDestination({ destinationSystemId: 2 });
    const before = store.getState().world;
    expect(() => store.getState().travelToSelectedDestination()).toThrow();
    expect(store.getState().world).toBe(before);
  });

  it('rejects a module whose optional member is not a function', () => {
    expect(() =>
      createGameModule(demo, { ...quietRules, createTravelArrival: 1 as unknown as TravelArrivalRule })
    ).toThrow('do not match');
  });
});

describe('session seeding', () => {
  const start = (sessionSeed?: () => number) => {
    const store = createAppStore(createGameModule(demo, quietRules), { sessionSeed });
    store.getState().startGame('surveyor');
    return store.getState().world!;
  };

  it('keeps starts reproducible without a seed source', () => {
    expect(start().randomState).toBe(start().randomState);
  });

  it('seeds the world stream from the source for each new session', () => {
    // Entry work draws after seeding, so compare sessions rather than raw seeds.
    expect(start(() => 1)).toEqual(start(() => 1));
    expect(start(() => 1).randomState).not.toBe(start(() => 2).randomState);
    expect(start(() => 1).randomState).not.toBe(start().randomState);
    expect(start(() => 1).progression?.randomState).not.toBe(start(() => 2).progression?.randomState);
  });

  it('draws a fresh seed on restart and rejects invalid seeds', () => {
    const seeds = [7, 8];
    const store = createAppStore(createGameModule(demo, quietRules), { sessionSeed: () => seeds.shift()! });
    store.getState().startGame('surveyor');
    expect(store.getState().world!.randomState).toBe(start(() => 7).randomState);
    store.getState().restartGame();
    expect(store.getState().world!.randomState).toBe(start(() => 8).randomState);
    expect(seeds).toEqual([]);
    expect(() => start(() => -1)).toThrow();
    expect(() => start(() => 1.5)).toThrow();
  });
});
