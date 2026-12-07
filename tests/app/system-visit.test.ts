/** Both entry paths share one ordered, atomic capability composition. */
import { describe, expect, it, vi } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { nextRandomUnit } from '../../src/random/seeded-random';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import type { EncounterShipSpec, VisitEncounterResult } from '../../src/simulation/contracts/encounter-rules';

const ship: EncounterShipSpec = {
  definitionId: 1,
  governmentId: 2,
  name: 'Entry Visitor',
  position: { x: 10, y: 20 },
  rotationDegrees: 0,
  initialTarget: { kind: 'planet' },
};

describe('system entry composition', () => {
  it('advances each visit ship stream independently without consuming the world stream', () => {
    const movement = vi.fn<typeof rules.updateNpcMovement>((npc, vessel, target, zoom, randomState, alert) => ({
      ...rules.updateNpcMovement(npc, vessel, target, zoom, randomState, alert),
      randomState: nextRandomUnit(randomState).state,
    }));
    const store = createAppStore(
      createGameModule(demo, {
        ...rules,
        updateNpcMovement: movement,
        createVisitEncounter: context => ({
          ships: [ship, { ...ship, governmentId: 1 }],
          randomState: context.randomState,
        }),
      })
    );
    store.getState().startGame('surveyor');
    const before = store.getState().world!;
    const actors = before.entities.filter(entity => entity.kind === 'npc-ship');
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(movement.mock.calls.map(call => call[4])).toEqual(actors.map(actor => actor.randomState));
    const after = store.getState().world!;
    expect(after.entities.filter(entity => entity.kind === 'npc-ship').map(actor => actor.randomState)).toEqual(
      actors.map(actor => nextRandomUnit(actor.randomState).state)
    );
    expect(after.randomState).toBe(before.randomState);
    const saved = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(saved);
    expect(store.getState().world).toEqual(after);
  });

  it('runs encounter, equipment, commerce and missions at start and arrival, publishing once', () => {
    const calls: string[] = [];
    const createEncounter = vi.fn((context: Parameters<NonNullable<typeof rules.createVisitEncounter>>[0]) => {
      calls.push('encounter');
      const step = nextRandomUnit(context.randomState);
      return { ships: [ship], randomState: step.state };
    });
    const game = createGameModule(demo, {
      ...rules,
      createVisitEncounter: createEncounter,
      createEquipmentMarket: context => {
        calls.push('equipment');
        expect(context.randomState).toBe(createEncounter.mock.results.at(-1)!.value.randomState);
        return { marketAdjustment: 0, randomState: context.randomState };
      },
      createCargoMarket: context => {
        calls.push('commerce');
        return rules.createCargoMarket!(context);
      },
      missions: {
        ...rules.missions!,
        createVisitMissions: context => {
          calls.push('missions');
          return rules.missions!.createVisitMissions(context);
        },
      },
    });
    const store = createAppStore(game);
    const observer = vi.fn();
    store.subscribe(observer);
    store.getState().startGame('surveyor');
    expect(observer).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(['encounter', 'equipment', 'commerce', 'commerce', 'missions']);
    const first = store.getState().world!;
    const visitor = first.entities.find(entity => entity.kind === 'npc-ship')!;
    expect(visitor.tradeSeed).not.toBeNull();
    expect(visitor.tradeOffer).not.toBeNull();
    expect(visitor.tradeDemand).not.toBeNull();
    const snapshot = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(snapshot);
    expect(createEncounter).toHaveBeenCalledTimes(1);
    expect(store.getState().world).toEqual(first);

    store.getState().selectDestination({ destinationSystemId: 2 });
    calls.length = 0;
    observer.mockClear();
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(observer).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(['encounter', 'equipment', 'commerce', 'missions']);
    store.getState().finishTravel(arrival);
    store.getState().selectDestination({ destinationSystemId: 1 });
    const returned = store.getState().travelToSelectedDestination()!;
    store.getState().finishTravel(returned);
    expect(createEncounter).toHaveBeenCalledTimes(3);
    const replacement = returned.entities.find(entity => entity.kind === 'npc-ship')!;
    expect(replacement.id).not.toBe(visitor.id);
    expect(replacement.randomState).not.toBe(visitor.randomState);
    expect(returned.entities.some(entity => entity.id === visitor.id)).toBe(false);
  });

  it('rejects invalid start/arrival output without publishing or consuming the visit', () => {
    let invalid = true;
    const game = createGameModule(demo, {
      ...rules,
      createVisitEncounter: context =>
        ({
          ships: [ship, { ...ship, governmentId: invalid ? 999 : 1 }],
          randomState: context.randomState,
        }) as VisitEncounterResult,
    });
    const store = createAppStore(game);
    const before = store.getState();
    const observer = vi.fn();
    store.subscribe(observer);
    expect(() => store.getState().startGame('surveyor')).toThrow();
    expect(store.getState()).toBe(before);
    expect(observer).not.toHaveBeenCalled();
    invalid = false;
    store.getState().startGame('surveyor');
    store.getState().selectDestination({ destinationSystemId: 2 });
    const departure = store.getState();
    invalid = true;
    observer.mockClear();
    expect(() => store.getState().travelToSelectedDestination()).toThrow();
    expect(store.getState()).toBe(departure);
    expect(observer).not.toHaveBeenCalled();
    invalid = false;
    expect(store.getState().travelToSelectedDestination()).not.toBeNull();
  });

  it('rejects an invalid actor-stream continuation without publishing a tick', () => {
    const store = createAppStore(
      createGameModule(demo, {
        ...rules,
        updateNpcMovement: (...args) => ({ ...rules.updateNpcMovement(...args), randomState: NaN }),
      })
    );
    store.getState().startGame('surveyor');
    const before = store.getState();
    const observer = vi.fn();
    store.subscribe(observer);
    expect(() => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS)).toThrow();
    expect(store.getState()).toBe(before);
    expect(observer).not.toHaveBeenCalled();
  });
});
