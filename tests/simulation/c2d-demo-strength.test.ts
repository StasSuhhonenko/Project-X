/** Independently authored values and effects exercise strength/report ownership. */
import { expect, it } from 'vitest';
import definition from '../../modules/demo/public/game/module.json';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { rules } from '../fixtures/quiet-demo-rules';

it('persists73→66 capacity and independent two-drone archive reporting across active restore, rollback and revisit', () => {
  const store = createAppStore(createGameModule(definition, rules));
  store.getState().startGame('lifecycle-survey');
  expect(store.getState().world!.lifecycle.systemStanding).toEqual([
    { systemId: 3, value: 5 },
    { systemId: 41, value: 12 },
    { systemId: 82, value: -4 },
  ]);
  expect(store.getState().world!.lifecycle.systemStrength).toEqual([{ systemId: 3, value: 73 }]);
  const station = store
    .getState()
    .world!.entities.find(entity => entity.kind === 'station' && entity.stationId === 'lumen-array')!;
  store.getState().selectTarget(station.id);
  Array.from({ length: 30 }).some(() => {
    if (!store.getState().world!.entities.some(entity => entity.id === station.id)) return true;
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true });
    return false;
  });
  const active = store.getState().world!;
  expect(active.entities.some(entity => entity.id === station.id)).toBe(false);
  expect(active.lifecycle.systemStrength).toEqual([{ systemId: 3, value: 66 }]);
  expect(active.lifecycle.systemStanding).toEqual([
    { systemId: 3, value: 7 },
    { systemId: 41, value: 17 },
    { systemId: 82, value: -7 },
  ]);
  expect(active.entities.filter(entity => entity.kind === 'npc-ship').map(entity => entity.generation?.name)).toEqual([
    'Archive Moth',
    'Archive Wren',
  ]);
  expect(selectPlayerEntity(active).feedback.communication).toEqual({
    sequence: 1,
    code: 'survey-archive',
    message: 'Archive collection is ready. Two survey drones will preserve the completed platform records.',
  });
  const snapshot = store.getState().captureSaveSnapshot();
  store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(snapshot)));
  // Death events are transient presentation: a restore never replays them.
  expect(store.getState().world).toEqual({ ...active, actorDeathEvents: [] });
  store.getState().selectDestination({ destinationSystemId: 1 });
  const origin = store.getState().world;
  const candidate = store.getState().travelToSelectedDestination()!;
  expect(candidate).not.toBeNull();
  store.getState().rollbackFailedTravel(candidate);
  expect(store.getState().world).toBe(origin);
  const retry = store.getState().travelToSelectedDestination()!;
  expect(retry).toEqual(candidate);
  store.getState().finishTravel(retry);
  store.getState().restoreSaveSnapshot(store.getState().captureSaveSnapshot());
  store.getState().selectDestination({ destinationSystemId: 3 });
  const returned = store.getState().travelToSelectedDestination()!;
  store.getState().finishTravel(returned);
  expect(returned.lifecycle.systemStrength).toEqual(active.lifecycle.systemStrength);
  expect(returned.lifecycle.systemStanding).toEqual(active.lifecycle.systemStanding);
  expect(returned.entities.filter(entity => entity.kind === 'npc-ship')).toEqual([]);
  expect(returned.entities.filter(entity => entity.kind === 'station')).toHaveLength(1);
  store.getState().restoreSaveSnapshot(snapshot);
  expect(store.getState().world).toEqual({ ...active, actorDeathEvents: [] });
});

it('rejects malformed remote scopes without publishing or turning them into routes', () => {
  const store = createAppStore(createGameModule(definition, rules));
  store.getState().startGame('lifecycle-survey');
  expect(definition.systems.some(system => [41, 82].includes(system.id))).toBe(false);
  [41, 82].forEach(destinationSystemId => {
    const before = store.getState().world;
    expect(() => store.getState().selectDestination({ destinationSystemId })).toThrow();
    expect(store.getState().world).toBe(before);
  });
  const valid = store.getState().captureSaveSnapshot();
  const mutations = [
    (save: any) => {
      save.world.lifecycle.systemStanding.pop();
    },
    (save: any) => {
      save.world.lifecycle.systemStanding[2].systemId = 83;
    },
    (save: any) => {
      save.world.lifecycle.systemStanding[2].value = Infinity;
    },
    (save: any) => {
      save.world.lifecycle.systemStanding.push({ systemId: 82, value: -4 });
    },
  ];
  mutations.forEach(mutate => {
    const invalid = structuredClone(valid);
    mutate(invalid);
    const before = store.getState().world;
    let publications = 0;
    const unsubscribe = store.subscribe(() => {
      publications += 1;
    });
    expect(() => store.getState().restoreSaveSnapshot(invalid)).toThrow();
    unsubscribe();
    expect(store.getState().world).toBe(before);
    expect(publications).toBe(0);
  });
});
