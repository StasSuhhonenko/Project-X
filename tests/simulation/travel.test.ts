/** S16 command acceptance against independent destination data and rules. */
import { describe, expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { advanceCalendarDate } from '../../src/features/travel/travel';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { selectPlayerEntity, WorldStateSchema } from '../../src/simulation/model/world-state';
import { rules } from '../fixtures/quiet-demo-rules';

const create = (input: unknown = demo, activeRules = rules) => {
  const store = createAppStore(createGameModule(input, activeRules));
  store.getState().startGame('surveyor');
  return store;
};

describe('inter-system travel simulation', () => {
  it('restores the exact departure and unlocks saves and ticks when arrival publication throws', () => {
    const store = create();
    store.getState().selectDestination({ destinationSystemId: 2 });
    const departure = store.getState().world!;
    const failure = new Error('Arrival observer failed.');
    const unsubscribe = store.subscribe(state => {
      if (state.world === departure) return;
      unsubscribe();
      throw failure;
    });

    expect(() => store.getState().travelToSelectedDestination()).toThrow(failure);
    expect(store.getState().world).toBe(departure);
    expect(store.getState().world!.date).toEqual({ major: 1, minor: 1 });
    expect(selectPlayerEntity(store.getState().world!).inventory.resources.fuel).toBe(20);
    expect(() => store.getState().captureSaveSnapshot()).not.toThrow();
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(store.getState().world!.tick).toBe(departure.tick + 1);

    const retry = store.getState().travelToSelectedDestination()!;
    expect(selectPlayerEntity(retry).inventory.resources.fuel).toBe(16);
    expect(retry.date).toEqual({ major: 1, minor: 8 });
    store.getState().finishTravel(retry);
    expect(() => store.getState().captureSaveSnapshot()).not.toThrow();
  });

  it('rolls back a failed destination view exactly once and permits a fresh retry', () => {
    const store = create();
    store.getState().selectDestination({ destinationSystemId: 2 });
    const departure = store.getState().world!;
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(arrival).not.toBe(departure);
    store.getState().rollbackFailedTravel(arrival);
    expect(store.getState().world).toBe(departure);
    store.getState().rollbackFailedTravel(arrival);
    expect(store.getState().world).toBe(departure);
    const retry = store.getState().travelToSelectedDestination()!;
    expect(selectPlayerEntity(retry).inventory.resources.fuel).toBe(16);
    store.getState().finishTravel(retry);
    store.getState().rollbackFailedTravel(retry);
    expect(store.getState().world).toBe(retry);
  });

  it('ignores stale failure completion after the world changes or the scene is disposed', () => {
    const store = create();
    store.getState().selectDestination({ destinationSystemId: 2 });
    const arrival = store.getState().travelToSelectedDestination()!;
    store.getState().finishTravel(arrival);
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    const advanced = store.getState().world!;
    store.getState().rollbackFailedTravel(arrival);
    expect(store.getState().world).toBe(advanced);
    store.getState().returnToMenu();
    store.getState().rollbackFailedTravel(arrival);
    expect(store.getState().world).toBeNull();
  });
  it('commits date, fuel, system and arrival composition in one world publication', () => {
    const store = create();
    const first = store.getState().world!;
    store.getState().selectDestination({ destinationSystemId: 2 });
    const selected = store.getState().world!;
    const publications: Array<{ system: number; fuel: number; minor: number }> = [];
    const unsubscribe = store.subscribe(state => {
      if (!state.world) return;
      publications.push({
        system: selectPlayerEntity(state.world).location.systemId,
        fuel: selectPlayerEntity(state.world).inventory.resources.fuel!,
        minor: state.world.date.minor,
      });
    });
    store.getState().travelToSelectedDestination();
    unsubscribe();
    const arrived = store.getState().world!;
    const player = selectPlayerEntity(arrived);
    expect(player.location).toEqual({ systemId: 2, position: { x: -48, y: 24 }, rotationDegrees: 90 });
    expect(player.inventory.resources).toEqual({ credits: 250, fuel: 16 });
    expect(arrived.date).toEqual({ major: 1, minor: 8 });
    expect(arrived.tick).toBe(first.tick);
    expect(arrived.selectedDestinationSystemId).toBeNull();
    expect(arrived.selectedTargetEntityId).toBeNull();
    expect(arrived.entities.map(entity => [entity.id, entity.kind])).toEqual([
      ['entity-1', 'player-ship'],
      ['entity-4', 'planet'],
    ]);
    expect(arrived.nextEntitySequence).toBe(5);
    expect(publications).toEqual([{ system: 2, fuel: 16, minor: 8 }]);
    expect(WorldStateSchema.parse(arrived)).toBeDefined();
    store.getState().travelToSelectedDestination();
    expect(store.getState().world).toBe(arrived);
    expect(selected.date).toEqual({ major: 1, minor: 1 });
  });

  it('can return through a new validated selection without reusing runtime IDs', () => {
    const store = create();
    store.getState().selectDestination({ destinationSystemId: 2 });
    const outward = store.getState().travelToSelectedDestination()!;
    store.getState().finishTravel(outward);
    store.getState().selectDestination({ destinationSystemId: 1 });
    store.getState().travelToSelectedDestination();
    const world = store.getState().world!;
    expect(selectPlayerEntity(world).location.systemId).toBe(1);
    expect(world.date).toEqual({ major: 1, minor: 15 });
    expect(selectPlayerEntity(world).inventory.resources.fuel).toBe(12);
    expect(world.entities.map(entity => entity.id)).toEqual(['entity-1', 'entity-5', 'entity-6']);
  });

  it('normalizes calendar rollover and restarts with a fresh origin/date', () => {
    expect(advanceCalendarDate({ major: 2903, minor: 90 }, 20, 99)).toEqual({ major: 2904, minor: 11 });
    const store = create();
    store.getState().selectDestination({ destinationSystemId: 2 });
    store.getState().travelToSelectedDestination();
    store.getState().restartGame();
    expect(store.getState().world!.date).toEqual({ major: 1, minor: 1 });
    expect(selectPlayerEntity(store.getState().world!).location.systemId).toBe(1);
  });

  it('rejects absent selection, insufficient fuel and repair with no partial state', () => {
    const store = create();
    const initial = store.getState().world!;
    store.getState().travelToSelectedDestination();
    expect(store.getState().world).toBe(initial);
    const lowFuel = structuredClone(demo);
    lowFuel.starts[0]!.player.resources.fuel = 3;
    const dryStore = create(lowFuel);
    dryStore.getState().selectDestination({ destinationSystemId: 2 });
    const selected = dryStore.getState().world!;
    dryStore.getState().travelToSelectedDestination();
    expect(dryStore.getState().world).toBe(selected);
    const repairing = structuredClone(demo);
    repairing.starts[0]!.player.repairing = true;
    const repairStore = create(repairing);
    repairStore.getState().selectDestination({ destinationSystemId: 2 });
    const before = repairStore.getState().world!;
    repairStore.getState().travelToSelectedDestination();
    expect(repairStore.getState().world).toBe(before);
  });

  it('rejects bad module output before changing the selected world', () => {
    const store = create(demo, {
      ...rules,
      estimateTravel: () => ({
        durationDays: 7,
        advanceDays: -1,
        fuelResourceId: 'fuel',
        fuelUnits: 4,
      }),
    });
    store.getState().selectDestination({ destinationSystemId: 2 });
    const selected = store.getState().world!;
    expect(() => store.getState().travelToSelectedDestination()).toThrow();
    expect(store.getState().world).toBe(selected);
  });
});
