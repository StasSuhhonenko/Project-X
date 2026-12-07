/** Independently authored retirement behavior verifies the shared lifecycle seam. */
import { describe, expect, it } from 'vitest';
import definition from '../../modules/demo/public/game/module.json';
import { createAppStore, type AppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { rules } from '../fixtures/quiet-demo-rules';

const fire = { ...IDLE_PLAYER_CONTROLS, firePrimary: true };
function scenario(overrides: Partial<typeof rules> = {}) {
  const game = createGameModule(definition, { ...rules, ...overrides });
  const store = createAppStore(game);
  store.getState().startGame('lifecycle-survey');
  const station = store
    .getState()
    .world!.entities.find(entity => entity.kind === 'station' && entity.stationId === 'lumen-array')!;
  store.getState().selectTarget(station.id);
  return { store, station, game };
}

/** Exercise public intents; no condition, energy, timer or destruction override. */
function shoot(store: AppStore, count: number) {
  const initial = selectPlayerEntity(store.getState().world!).armament.shotSequence;
  const reached = Array.from({ length: 100 }).some(() => {
    if (selectPlayerEntity(store.getState().world!).armament.shotSequence >= initial + count) return true;
    store.getState().advanceWorld(fire);
    return false;
  });
  expect(reached).toBe(true);
}

describe('independent station lifecycle', () => {
  it('retains partial active damage, retires through real fire, and restores from either side of travel', () => {
    const { store, station, game } = scenario();
    const initial = store.getState().captureSaveSnapshot();
    const initialBytes = JSON.stringify(initial);
    shoot(store, 1);
    const partial = store.getState().captureSaveSnapshot();
    const partialStation = partial.world.entities.find(entity => entity.id === station.id);
    expect(partialStation?.kind === 'station' && partialStation.combat?.strength).toBe(8);
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(partial)));
    expect(store.getState().captureSaveSnapshot()).toEqual(partial);
    shoot(store, 2);
    const retired = store.getState().world!;
    expect(retired.entities.some(entity => entity.id === station.id)).toBe(false);
    expect(retired.lifecycle.stationMembershipOverrides).toEqual([{ stationRecordId: 'array-record', present: false }]);
    expect(retired.lifecycle.systemStanding).toEqual([
      { systemId: 3, value: 7 },
      { systemId: 41, value: 17 },
      { systemId: 82, value: -7 },
    ]);
    expect(retired.entities.filter(entity => entity.kind === 'npc-ship')).toHaveLength(2);
    expect(retired.randomState).toBe(initial.world.randomState);
    expect(retired.selectedTargetEntityId).toBeNull();
    const capturedRetirement = store.getState().captureSaveSnapshot();
    store.getState().selectDestination({ destinationSystemId: 1 });
    const before = store.getState().world!;
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(arrival).not.toBeNull();
    expect(() => store.getState().captureSaveSnapshot()).toThrow('Travel must finish');
    store.getState().advanceWorld(fire);
    expect(store.getState().world).toBe(arrival);
    store.getState().rollbackFailedTravel(arrival);
    expect(store.getState().world).toBe(before);
    const retry = store.getState().travelToSelectedDestination()!;
    expect(retry).toEqual(arrival);
    store.getState().finishTravel(retry);
    const otherSide = store.getState().captureSaveSnapshot();
    const restored = createAppStore(game);
    restored.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(otherSide)));
    restored.getState().selectDestination({ destinationSystemId: 3 });
    const returned = restored.getState().travelToSelectedDestination()!;
    restored.getState().finishTravel(returned);
    expect(returned.entities.filter(entity => entity.kind === 'station').map(entity => entity.stationId)).toEqual([
      'lumen-archive',
    ]);
    expect(returned.lifecycle.systemStanding).toEqual([
      { systemId: 3, value: 7 },
      { systemId: 41, value: 17 },
      { systemId: 82, value: -7 },
    ]);
    expect(restored.getState().captureSaveSnapshot().world.lifecycle.stationSpawnSlots).toHaveLength(2);
    restored.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(capturedRetirement)));
    expect(restored.getState().world!.lifecycle.stationSpawnSlots).toHaveLength(3);
    expect(JSON.stringify(initial)).toBe(initialBytes);
    expect(Object.isFrozen(retired.lifecycle.stationMembershipOverrides[0])).toBe(true);
  });

  it('reconstructs surviving strength on revisit while retaining the saved active snapshot', () => {
    const { store, station } = scenario();
    shoot(store, 1);
    const saved = store.getState().captureSaveSnapshot();
    store.getState().selectDestination({ destinationSystemId: 1 });
    const away = store.getState().travelToSelectedDestination()!;
    store.getState().finishTravel(away);
    store.getState().selectDestination({ destinationSystemId: 3 });
    const returned = store.getState().travelToSelectedDestination()!;
    store.getState().finishTravel(returned);
    const current = returned.entities.find(entity => entity.kind === 'station' && entity.stationId === 'lumen-array');
    expect(current?.kind === 'station' && current.combat?.strength).toBe(13);
    expect(current?.id).not.toBe(station.id);
    const prior = saved.world.entities.find(entity => entity.id === station.id);
    expect(prior?.kind === 'station' && prior.combat?.strength).toBe(8);
  });

  it.each([
    'healing',
    'foreign membership',
    'foreign standing',
    'invalid random state',
    'throw after local calculation',
  ])('rejects %s with no payment, stream advance or store publication', failure => {
    const { store } = scenario({
      resolveStationHit: context =>
        failure === 'healing' ? context.target.strength + 1 : rules.resolveStationHit!(context),
      resolveLifecycleHit: context => {
        const result = rules.resolveLifecycleHit!(context)!;
        if (failure === 'foreign membership')
          return { ...result, stationMembershipUpdates: [{ stationRecordId: 'archive-record', present: false }] };
        if (failure === 'foreign standing') return { ...result, standingUpdates: [{ systemId: 1, value: 99 }] };
        if (failure === 'invalid random state') return { ...result, randomState: 0x100000000 };
        throw new Error('Detached calculation failed');
      },
    });
    // Source initial cooldown is respected before the faulting accepted shot.
    Array.from({ length: 4 }).forEach(() => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
    const before = store.getState().world!;
    let publications = 0;
    const unsubscribe = store.subscribe(() => {
      publications += 1;
    });
    expect(() => store.getState().advanceWorld(fire)).toThrow();
    expect(store.getState().world).toBe(before);
    expect(publications).toBe(0);
    unsubscribe();
  });

  it('rejects malformed, incompatible and contradictory saves without replacing a pending arrival', () => {
    const { store } = scenario();
    shoot(store, 3);
    const valid = JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot()));
    store.getState().selectDestination({ destinationSystemId: 1 });
    const before = store.getState().world!;
    const arrival = store.getState().travelToSelectedDestination()!;
    const corruptions = [
      (save: typeof valid) => {
        save.saveSchemaVersion = 2;
      },
      (save: typeof valid) => {
        save.module.schemaVersion = 9;
      },
      (save: typeof valid) => {
        save.module.rulesApiVersion = 10;
      },
      (save: typeof valid) => {
        delete save.world.lifecycle;
      },
      (save: typeof valid) => {
        save.startId = 'surveyor';
      },
      (save: typeof valid) => {
        save.world.lifecycle.stationMembershipOverrides.push({ stationRecordId: 'array-record', present: false });
      },
      (save: typeof valid) => {
        save.world.lifecycle.stationMembershipOverrides[0].stationRecordId = 'unknown';
      },
      (save: typeof valid) => {
        save.world.lifecycle.stationMembershipOverrides[0].present = true;
      },
      (save: typeof valid) => {
        save.world.lifecycle.stationSpawnSlots = [null];
      },
      (save: typeof valid) => {
        save.world.lifecycle.systemStanding[0].systemId = 2;
      },
    ];
    corruptions.forEach(corrupt => {
      const input = structuredClone(valid);
      corrupt(input);
      expect(() => store.getState().restoreSaveSnapshot(input)).toThrow();
      expect(store.getState().world).toBe(arrival);
      expect(() => store.getState().captureSaveSnapshot()).toThrow('Travel must finish');
    });
    store.getState().rollbackFailedTravel(arrival);
    expect(store.getState().world).toBe(before);
    expect(valid.world.lifecycle.stationMembershipOverrides).toEqual([
      { stationRecordId: 'array-record', present: false },
    ]);
  });
});
