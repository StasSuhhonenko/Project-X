/** Ordinary-world coverage through validated starts, paid pilot commands,
 * actual travel, save boundaries and the original presentation read models.
 * Only initial fuel differs from the authored Earth Officer start.
 */
import { describe, expect, it } from 'vitest';
import { createAppStore, type AppStore } from '@engine/app/app-store';
import { selectPlayerEntity, type WorldState } from '@engine/simulation/model/world-state';
import { selectPlanetContactView, selectSelectedContactView } from '@engine/ui/contact-selector';
import { createContactReadModel } from '../features/contact/ui/contact-read-model';
import { lifecycleMetadata, ordinaryLifecycleMetadata } from '../features/population/lifecycle-content';
import { validateGeneratedActor } from '../features/population/station-lifecycle';
import { ORDINARY_PAID_CASES, ORDINARY_SYSTEM_IDS } from './c2-ordinary-acceptance-cases';
import { createFundedEarthGame, destroyThroughCommands } from './c2f-acceptance-pilot';

const game = createFundedEarthGame();
const recordId = (record: number) => `bm1-station-record-${String(record).padStart(3, '0')}`;
function stations(world: WorldState) {
  return world.entities.filter(entity => entity.kind === 'station');
}
function travel(store: AppStore, systemId: number) {
  store.getState().selectDestination({ destinationSystemId: systemId });
  const arrival = store.getState().travelToSelectedDestination();
  expect(arrival).not.toBeNull();
  store.getState().finishTravel(arrival!);
  return store.getState().captureSaveSnapshot();
}
function fresh(systemId: number) {
  const store = createAppStore(game);
  store.getState().startGame(systemId === 34 ? 'borg' : 'earth-officer');
  if (selectPlayerEntity(store.getState().world!).location.systemId !== systemId) travel(store, systemId);
  return store;
}
function rejectWithoutPublication(store: AppStore, input: unknown) {
  const before = store.getState().world;
  let count = 0;
  const unsubscribe = store.subscribe(() => {
    count += 1;
  });
  try {
    expect(() => store.getState().restoreSaveSnapshot(input)).toThrow();
  } finally {
    unsubscribe();
  }
  expect(store.getState().world).toBe(before);
  expect(count).toBe(0);
}

describe('C2 ordinary system initialization and saved identity', () => {
  it.each(ORDINARY_SYSTEM_IDS)('system%s preserves source row order, state10 and visit ownership', systemId => {
    const store = fresh(systemId),
      snapshot = store.getState().captureSaveSnapshot();
    const expected = lifecycleMetadata.stations.filter(row => row.homeSystemId === systemId && row.initiallyPresent);
    expect(stations(snapshot.world).map(entity => entity.combat?.recordId)).toEqual(expected.map(row => row.id));
    stations(snapshot.world).forEach((entity, index) => {
      const row = expected[index]!;
      const definition = game.catalog.getStructureDefinition(row.structureDefinitionId)!;
      const maximum = definition.maximumHull + definition.maximumShields;
      expect(entity.combat).toMatchObject({
        strength: row.sourceState === 10 ? 10 : maximum,
        maximumStrength: maximum,
        state: { blameDeath: false, cloaked: false, opacity: 100, fallbackPrimaryWeaponId: null },
        navigation: { targetEntityId: null, targetOffset: { x: 0, y: 0 } },
      });
    });
    expect(snapshot.world.lifecycle.systemStanding.map(entry => entry.systemId)).toEqual(
      Array.from({ length: 51 }, (_, index) => index + 1)
    );
    // C10c persists authored strength on all48 supported systems, including
    // stationless/unowned worlds; station membership and C2 profiles stay exact.
    expect(snapshot.world.lifecycle.systemStrength).toEqual(
      game.definition.systems
        .map(system => ({ systemId: system.id, value: system.initialStrength }))
        .sort((a, b) => a.systemId - b.systemId)
    );
    store.getState().restoreSaveSnapshot(snapshot);
    expect(store.getState().captureSaveSnapshot()).toEqual(snapshot);
    // The source experience prerequisite still blocks entry into Vex; its Borg
    // start supplies initialization proof without forging progression to enter.
    if (systemId === 34) return;
    const departure = travel(store, systemId === 1 ? 12 : 1);
    if (systemId === 38) {
      // Use a return seed that leaves Qonos stations intact so the full authored row order can be checked.
      store.getState().restoreSaveSnapshot({ ...departure, world: { ...departure.world, randomState: 0 } });
    }
    travel(store, systemId);
    expect(stations(store.getState().world!).map(entity => entity.combat?.recordId)).toEqual(
      expected.map(row => row.id)
    );
    const visit = store.getState().world!.lifecycle.activeStationVisit;
    expect(visit?.settledStationRecordIds ?? []).toEqual([]);
  });

  it('keeps special station rows and missing system52 prestige outside the active capability', () => {
    expect(
      game.definition.systems
        .filter(system => system.governmentId !== null)
        .map(system => system.id)
        .sort((a, b) => a - b)
    ).toEqual(ORDINARY_SYSTEM_IDS);
    const records = game.definition.lifecycle!.mutableStationRecordIds;
    expect(records).toHaveLength(159);
    [1, 2, 152, 153, 154, 165, 166].forEach(record => expect(records).not.toContain(recordId(record)));
    expect(lifecycleMetadata.stations.filter(row => row.sourceState === 10).map(row => row.sourceRecordNumber)).toEqual(
      [37, 38, 39, 70, 84, 102, 163]
    );
    game.definition.starts.forEach(start => {
      expect(start.systemStandingDefaults?.map(entry => entry.systemId)).toEqual(
        Array.from({ length: 51 }, (_, index) => index + 1)
      );
    });
  });
});

describe('C2 new-government paid death and continuation', () => {
  it.each(ORDINARY_PAID_CASES)(
    '$id pays source hits, persists effects and suppresses its unique row on revisit',
    scenario => {
      const store = fresh(scenario.systemId);
      const initial = store.getState().captureSaveSnapshot();
      const victim = stations(initial.world).find(entity => entity.combat?.recordId === recordId(scenario.record))!;
      const definition = game.catalog.getStructureDefinition(victim.definitionId)!;
      store.getState().selectTarget(victim.id);
      expect(createContactReadModel(selectSelectedContactView(store.getState())!, game.definition).asset).toBe(
        `contact-station-${victim.definitionId}.svg`
      );
      const expectedShots = Math.ceil(victim.combat!.strength / 3);
      destroyThroughCommands(store, game, victim.id);
      const after = store.getState().captureSaveSnapshot();
      expect(selectPlayerEntity(after.world).armament.shotSequence).toBe(expectedShots);
      expect(after.world.selectedTargetEntityId).toBeNull();
      expect(after.world.lifecycle.stationMembershipOverrides).toEqual([
        { stationRecordId: recordId(scenario.record), present: false },
      ]);
      expect(after.world.lifecycle.activeStationVisit?.settledStationRecordIds).toEqual([recordId(scenario.record)]);
      const last = stations(initial.world).length === 1;
      const generated = after.world.entities.filter(entity => entity.kind === 'npc-ship' && entity.generation);
      expect(generated).toHaveLength(last ? 11 : 1);
      generated.forEach(entity => {
        if (entity.kind !== 'npc-ship' || !entity.generation) throw Error('Expected generated defender');
        expect(
          validateGeneratedActor({
            systemId: scenario.systemId,
            definitionId: entity.definitionId,
            generation: entity.generation,
          })
        ).toBe(true);
        expect(entity.generation.governmentId).toBe(scenario.governmentId);
        const profile = ordinaryLifecycleMetadata.governmentProfiles.find(
          row => row.governmentId === scenario.governmentId
        )!;
        expect(profile.roster).toContain(entity.definitionId);
        expect(entity.generation.raceId).toBe(profile.raceId);
        expect(entity.generation.name.startsWith(profile.namePrefix)).toBe(true);
        expect(lifecycleMetadata.names).toContain(entity.generation.name.slice(profile.namePrefix.length));
        const forged = {
          ...after,
          world: {
            ...after.world,
            entities: after.world.entities.map(candidate =>
              candidate.id === entity.id ? { ...entity, generation: { ...entity.generation, raceId: 999 } } : candidate
            ),
          },
        };
        rejectWithoutPublication(store, forged);
      });
      const priorStrength = initial.world.lifecycle.systemStrength.find(
        entry => entry.systemId === scenario.systemId
      )!.value;
      const expectedStrength = priorStrength - (last ? definition.constructionScale * 10 : 0);
      expect(after.world.lifecycle.systemStrength.find(entry => entry.systemId === scenario.systemId)?.value).toBe(
        expectedStrength
      );
      expect(Boolean(selectPlayerEntity(after.world).feedback.communication)).toBe(last);
      expect(
        createContactReadModel(selectPlanetContactView(store.getState(), game.definition)!, game.definition).texts
          .strength
      ).toBe(`Strength: ${expectedStrength}`);
      after.world.lifecycle.systemStanding
        .filter(entry => entry.systemId !== scenario.systemId)
        .forEach(entry => {
          const prior = initial.world.lifecycle.systemStanding.find(
            candidate => candidate.systemId === entry.systemId
          )!.value;
          const sameGovernment =
            lifecycleMetadata.governments.find(row => row.systemId === entry.systemId)?.governmentId ===
            scenario.governmentId;
          expect(entry.value).toBe(prior - (sameGovernment && scenario.governmentId !== 12 ? 1 : 0));
        });
      if (scenario.governmentId === 12) {
        const before = initial.world.lifecycle.systemStanding.find(
          entry => entry.systemId === scenario.systemId
        )!.value;
        const current = after.world.lifecycle.systemStanding.find(entry => entry.systemId === scenario.systemId)!.value;
        expect(current).toBeLessThanOrEqual(before);
        expect(current).toBeGreaterThanOrEqual(Math.min(-1, before - definition.constructionScale * 4));
      }
      store.getState().restoreSaveSnapshot(after);
      expect(store.getState().captureSaveSnapshot()).toEqual(after);
      rejectWithoutPublication(store, { ...after, module: { ...after.module, schemaVersion: 13 } });
      rejectWithoutPublication(store, { ...after, module: { ...after.module, version: '0.19.0' } });
      travel(store, 1);
      const returned = travel(store, scenario.systemId);
      expect(stations(returned.world).some(entity => entity.combat?.recordId === recordId(scenario.record))).toBe(
        false
      );
      expect(returned.world.lifecycle.systemStanding).toEqual(after.world.lifecycle.systemStanding);
      expect(returned.world.lifecycle.systemStrength).toEqual(after.world.lifecycle.systemStrength);
      expect(returned.world.entities.filter(entity => entity.kind === 'npc-ship' && entity.generation)).toEqual([]);
    },
    120000
  );
});
