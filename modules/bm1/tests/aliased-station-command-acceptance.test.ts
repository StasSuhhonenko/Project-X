/** Source-qualified batch integration through paid public commands. Funding
 * adjusts starting fuel and player hull. No live or saved durability or memberships
 * are injected. Cross-system cases prove first death and suppressed real entry,
 * never an ordinarily reachable second cross-system alias callback. */
import { describe, expect, it } from 'vitest';
import { createAppStore, type AppStore } from '@engine/app/app-store';
import { NpcGenerationSchema } from '@engine/simulation/model/lifecycle-state';
import { selectPlayerEntity, type WorldState } from '@engine/simulation/model/world-state';
import { selectPlanetContactView, selectSelectedContactView } from '@engine/ui/contact-view';
import { selectSelectedTargetView } from '@engine/ui/selected-target-view';
import { createContactReadModel } from '../features/contact/ui/contact-read-model';
import { lifecycleMetadata, ordinaryLifecycleMetadata } from '../features/population/lifecycle-content';
import { validateGeneratedActor } from '../features/population/station-lifecycle';
import { createTacticalReadModel } from '../shell/tactical/tactical-read-model';
import { createFundedEarthGame, destroyThroughCommands } from './funded-earth-pilot';

const game = createFundedEarthGame();
const recordId = (record: number) => `bm1-station-record-${String(record).padStart(3, '0')}`;
function station(world: WorldState, record: number) {
  const actor = world.entities.find(
    entity => entity.kind === 'station' && entity.combat?.recordId === recordId(record)
  );
  if (!actor || actor.kind !== 'station') throw new Error(`Missing reviewed station record${record}`);
  return actor;
}
function hasStation(world: WorldState, record: number) {
  return world.entities.some(entity => entity.kind === 'station' && entity.combat?.recordId === recordId(record));
}
function rejectSnapshot(store: AppStore, input: unknown) {
  const before = store.getState().world;
  let publications = 0;
  const unsubscribe = store.subscribe(() => {
    publications += 1;
  });
  try {
    expect(() => store.getState().restoreSaveSnapshot(input)).toThrow();
  } finally {
    unsubscribe();
  }
  expect(store.getState().world).toBe(before);
  expect(publications).toBe(0);
}
/** Uses actual travel validation/arrival and save restore. No arrival state is
 * imported from a fixture, so membership suppression is exercised at entry. */
function travel(store: AppStore, destinationSystemId: number) {
  if (selectPlayerEntity(store.getState().world!).location.systemId === destinationSystemId) return;
  store.getState().selectDestination({ destinationSystemId });
  const arrival = store.getState().travelToSelectedDestination();
  expect(arrival).not.toBeNull();
  store.getState().finishTravel(arrival!);
  const save = store.getState().captureSaveSnapshot();
  store.getState().restoreSaveSnapshot(save);
  expect(store.getState().captureSaveSnapshot()).toEqual(save);
}
const crossCases = [
  { record: 18, system: 1, counterpart: 23, remote: 4, hits: 334, type: 86 },
  { record: 23, system: 4, counterpart: 18, remote: 1, hits: 334, type: 86 },
  { record: 123, system: 38, counterpart: 150, remote: 45, hits: 334, type: 86 },
  { record: 150, system: 45, counterpart: 123, remote: 38, hits: 17, type: 78 },
  { record: 126, system: 38, counterpart: 144, remote: 43, hits: 1167, type: 79 },
  { record: 144, system: 43, counterpart: 126, remote: 38, hits: 117, type: 80 },
];

describe('First deaths across systems with aliased stations', () => {
  it.each(crossCases)(
    'record$record paid death suppresses record$counterpart on real entry',
    ({ record, system, counterpart, remote, hits, type }) => {
      const store = createAppStore(game);
      store.getState().startGame('earth-officer');
      travel(store, system);
      const victim = station(store.getState().world!, record);
      store.getState().selectTarget(victim.id);
      expect(createContactReadModel(selectSelectedContactView(store.getState())!, game.definition).asset).toBe(
        `contact-station-${type}.svg`
      );
      expect(createTacticalReadModel(selectSelectedTargetView(store.getState()), game.definition)?.asset).toBe(
        `target-pic-${type}.svg`
      );
      const beforeStanding = store.getState().world!.lifecycle.systemStanding;
      const before = selectPlayerEntity(store.getState().world!).armament.shotSequence;
      destroyThroughCommands(store, game, victim.id);
      const first = store.getState().captureSaveSnapshot();
      expect(selectPlayerEntity(first.world).armament.shotSequence - before).toBe(hits);
      expect(hasStation(first.world, record)).toBe(false);
      expect(first.world.selectedTargetEntityId).toBeNull();
      expect(first.world.lifecycle.stationMembershipOverrides).toEqual(
        [record, counterpart].sort((a, b) => a - b).map(value => ({ stationRecordId: recordId(value), present: false }))
      );
      expect(first.world.lifecycle.activeStationVisit?.settledStationRecordIds).toEqual([recordId(record)]);
      const alliedScopes =
        system === 1 || system === 4 ? [1, 2, 3, 4, 5, 7, 8, 9] : [20, 21, 36, 37, 38, 39, 40, 42, 43, 44, 45, 46];
      first.world.lifecycle.systemStanding
        .filter(entry => entry.systemId !== system)
        .forEach(entry => {
          const prior = beforeStanding.find(candidate => candidate.systemId === entry.systemId)!.value;
          expect(entry.value).toBe(prior - (alliedScopes.includes(entry.systemId) ? 1 : 0));
        });
      const generated = first.world.entities.filter(entity => entity.kind === 'npc-ship' && entity.generation);
      expect(generated).toHaveLength(record === 150 ? 11 : 1);
      if (record === 150) {
        expect(first.world.lifecycle.systemStrength.find(entry => entry.systemId === 45)?.value).toBe(5980);
        expect(selectPlayerEntity(first.world).feedback.communication).not.toBeNull();
        const contact = createContactReadModel(
          selectPlanetContactView(store.getState(), game.definition)!,
          game.definition
        );
        expect(contact.texts.strength).toBe('Strength: 5980');
      }
      store.getState().restoreSaveSnapshot(first);
      expect(store.getState().captureSaveSnapshot()).toEqual(first);
      const lifecycle = first.world.lifecycle;
      const withLifecycle = (changed: typeof lifecycle) => ({
        ...first,
        world: { ...first.world, lifecycle: changed },
      });
      // Even a remote row with no current actor remains part of the same exact
      // alias group. Loading a forged half-group must not publish a partial world.
      rejectSnapshot(
        store,
        withLifecycle({
          ...lifecycle,
          stationMembershipOverrides: lifecycle.stationMembershipOverrides.filter(
            entry => entry.stationRecordId !== recordId(counterpart)
          ),
        })
      );
      rejectSnapshot(store, withLifecycle({ ...lifecycle, systemStanding: lifecycle.systemStanding.slice(0, -1) }));
      if (system !== 45)
        rejectSnapshot(
          store,
          withLifecycle({
            ...lifecycle,
            systemStrength: lifecycle.systemStrength.filter(entry => entry.systemId !== 45),
          })
        );
      if (record === 150) {
        [{ name: 'ISS Forged' }, { raceId: 2 }, { governmentId: 1 }].forEach(change =>
          rejectSnapshot(store, {
            ...first,
            world: {
              ...first.world,
              entities: first.world.entities.map(entity =>
                entity.kind === 'npc-ship' && entity.generation
                  ? { ...entity, generation: { ...entity.generation, ...change } }
                  : entity
              ),
            },
          })
        );
      }
      // An old identity cannot replay the settlement or spend another shot.
      const beforeReplay = store.getState().world;
      expect(() => store.getState().selectTarget(victim.id)).toThrow();
      expect(store.getState().world).toBe(beforeReplay);
      travel(store, remote);
      expect(hasStation(store.getState().world!, counterpart)).toBe(false);
      expect(store.getState().world!.lifecycle.stationMembershipOverrides).toEqual(
        first.world.lifecycle.stationMembershipOverrides
      );
      travel(store, system);
      expect(hasStation(store.getState().world!, record)).toBe(false);
      expect(store.getState().world!.lifecycle.activeStationVisit?.settledStationRecordIds).toEqual([]);
      expect(
        store.getState().world!.entities.filter(entity => entity.kind === 'npc-ship' && entity.generation)
      ).toEqual([]);
      if (record === 150)
        expect(store.getState().world!.lifecycle.systemStrength.find(entry => entry.systemId === 45)?.value).toBe(5980);
    },
    120000
  );
});

describe('Government 2 generation boundary', () => {
  it('requires each reviewed Klingon roster/race/prefix/system and rejects unsupported contexts', () => {
    const generation = {
      policyId: 'bm1-station-lifecycle',
      governmentId: 2,
      raceId: 3,
      name: 'IKC ' + lifecycleMetadata.names[0]!,
    };
    [38, 43, 45].forEach(systemId =>
      ordinaryLifecycleMetadata.governmentProfiles
        .find(profile => profile.governmentId === 2)!
        .roster.forEach(definitionId => {
          const context = { systemId, definitionId, generation };
          expect(validateGeneratedActor(context)).toBe(true);
          expect(validateGeneratedActor({ ...context, definitionId: 6 })).toBe(false);
          // A transferred system can hold defenders born under this government.
          expect(validateGeneratedActor({ ...context, systemId: 4 })).toBe(true);
          expect(validateGeneratedActor({ ...context, generation: { ...generation, governmentId: 44 } })).toBe(false);
          // An undeclared system cannot hold generated defenders.
          expect(validateGeneratedActor({ ...context, systemId: 99 })).toBe(false);
          expect(validateGeneratedActor({ ...context, generation: { ...generation, raceId: 2 } })).toBe(false);
          expect(
            validateGeneratedActor({
              ...context,
              generation: { ...generation, name: 'ISS ' + lifecycleMetadata.names[0]! },
            })
          ).toBe(false);
          expect(validateGeneratedActor({ ...context, generation: { ...generation, name: 'IKC Unreviewed' } })).toBe(
            false
          );
          expect(NpcGenerationSchema.safeParse({ ...generation, blameDeath: true }).success).toBe(false);
        })
    );
  });
});

describe('Coincident Lfort actors', () => {
  it.each([
    [149, 151],
    [151, 149],
  ])(
    'record%s then record%s retain distinct deaths and restore only on re-entry',
    (firstRecord, secondRecord) => {
      const store = createAppStore(game);
      store.getState().startGame('earth-officer');
      travel(store, 43);
      const first = station(store.getState().world!, firstRecord),
        survivor = station(store.getState().world!, secondRecord);
      expect(first.id).not.toBe(survivor.id);
      expect(first.location).toEqual(survivor.location);
      const before = selectPlayerEntity(store.getState().world!).armament.shotSequence;
      destroyThroughCommands(store, game, first.id);
      store.getState().selectTarget(survivor.id);
      const partial = store.getState().captureSaveSnapshot();
      expect(selectPlayerEntity(partial.world).armament.shotSequence - before).toBe(1167);
      expect(station(partial.world, secondRecord).combat!.strength).toBe(3500);
      expect(partial.world.lifecycle.stationMembershipOverrides).toEqual(
        [149, 151].map(record => ({ stationRecordId: recordId(record), present: false }))
      );
      const restored = createAppStore(game);
      restored.getState().restoreSaveSnapshot(partial);
      expect(restored.getState().captureSaveSnapshot()).toEqual(partial);
      expect(restored.getState().world!.selectedTargetEntityId).toBe(survivor.id);
      // Leaving after only one death discards the negative-row survivor.
      travel(restored, 38);
      travel(restored, 43);
      expect(hasStation(restored.getState().world!, 149) || hasStation(restored.getState().world!, 151)).toBe(false);
      destroyThroughCommands(store, game, survivor.id);
      const complete = store.getState().captureSaveSnapshot();
      expect(selectPlayerEntity(complete.world).armament.shotSequence - before).toBe(2334);
      expect(complete.world.lifecycle.stationMembershipOverrides).toEqual([]);
      expect(complete.world.lifecycle.activeStationVisit?.settledStationRecordIds).toEqual([
        recordId(firstRecord),
        recordId(secondRecord),
      ]);
      expect(hasStation(complete.world, 149) || hasStation(complete.world, 151)).toBe(false);
      expect(complete.world.entities.filter(entity => entity.kind === 'npc-ship' && entity.generation)).toHaveLength(2);
      store.getState().restoreSaveSnapshot(complete);
      expect(store.getState().captureSaveSnapshot()).toEqual(complete);
      travel(store, 38);
      travel(store, 43);
      expect(station(store.getState().world!, 149).combat!.strength).toBe(3500);
      expect(station(store.getState().world!, 151).combat!.strength).toBe(3500);
    },
    120000
  );
});
