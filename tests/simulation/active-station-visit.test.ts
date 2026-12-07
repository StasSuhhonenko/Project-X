/** Independent paired content exercises strict shared visit boundaries. */
import { describe, expect, it } from 'vitest';
import definition from '../../modules/demo/public/game/module.json';
import { createAppStore, type AppStore } from '../../src/app/app-store';
import { createGameModule, loadGameModule } from '../../src/content/game-module';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { applyLifecycleHit, prepareLifecycleHit } from '../../src/simulation/features/lifecycle-hit';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { rules } from '../fixtures/quiet-demo-rules';

const fire = { ...IDLE_PLAYER_CONTROLS, firePrimary: true };
const north = 'weft-north-record';
const south = 'weft-south-record';
function setup(overrides: Partial<typeof rules> = {}) {
  const game = createGameModule(definition, { ...rules, ...overrides });
  const store = createAppStore(game);
  store.getState().startGame('paired-survey');
  return { game, store };
}
function select(store: AppStore, recordId: string) {
  const station = store
    .getState()
    .world!.entities.find(entity => entity.kind === 'station' && entity.combat?.recordId === recordId)!;
  store.getState().selectTarget(station.id);
  return station;
}
function shoot(store: AppStore, count: number) {
  const until = selectPlayerEntity(store.getState().world!).armament.shotSequence + count;
  expect(
    Array.from({ length: 100 }).some(() => {
      if (selectPlayerEntity(store.getState().world!).armament.shotSequence >= until) return true;
      store.getState().advanceWorld(fire);
      return false;
    })
  ).toBe(true);
}
function ready(store: AppStore) {
  const frames = selectPlayerEntity(store.getState().world!).armament.cooldownRemainingFrames;
  Array.from({ length: frames }).forEach(() => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
}

describe('active station visit boundaries', () => {
  it.each(['false', 'nonboolean', 'throw', 'mutation'])(
    'rejects an invalid fresh membership policy (%s) before exposing a module',
    async failure => {
      const { store } = setup();
      const before = store.getState();
      const inputBytes = JSON.stringify(definition);
      let validations = 0;
      const inputs: Array<{ readonly empty: boolean; readonly frozen: boolean }> = [];
      const invalidRules = {
        ...rules,
        validateStationMembership: (
          overrides: Parameters<NonNullable<typeof rules.validateStationMembership>>[0],
          records: Parameters<NonNullable<typeof rules.validateStationMembership>>[1]
        ): boolean => {
          validations += 1;
          // Record observations for assertions outside the expected rejection;
          // an assertion thrown here could otherwise masquerade as policy failure.
          inputs.push({
            empty: overrides.length === 0,
            frozen:
              Object.isFrozen(overrides) &&
              Object.isFrozen(records) &&
              records.every(record => Object.isFrozen(record)),
          });
          if (failure === 'throw') throw new Error('Rejected authored baseline.');
          if (failure === 'mutation') (records[0] as { initialPresence: boolean }).initialPresence = false;
          if (failure === 'nonboolean') return 'yes' as unknown as boolean;
          return false;
        },
      };
      let publications = 0;
      const unsubscribe = store.subscribe(() => {
        publications += 1;
      });
      expect(() => createGameModule(definition, invalidRules)).toThrow();
      await expect(loadGameModule(invalidRules, async () => Response.json(definition))).rejects.toThrow();
      unsubscribe();
      expect(validations).toBe(2);
      expect(inputs).toEqual([
        { empty: true, frozen: true },
        { empty: true, frozen: true },
      ]);
      expect(publications).toBe(0);
      expect(store.getState()).toBe(before);
      expect(JSON.stringify(definition)).toBe(inputBytes);
    }
  );

  it('supplies actual authored defaults and permissions to the policy before activation', () => {
    const changed = structuredClone(definition);
    changed.lifecycle.stationRecords.find(record => record.id === north)!.initialPresence = false;
    const validateStationMembership: NonNullable<typeof rules.validateStationMembership> = (overrides, records) => {
      const expected = definition.lifecycle.stationRecords;
      return (
        rules.validateStationMembership!(overrides, records) &&
        records.length === expected.length &&
        records.every(record => {
          const authored = expected.find(candidate => candidate.id === record.id);
          return (
            authored?.initialPresence === record.initialPresence &&
            record.mutable === definition.lifecycle.mutableStationRecordIds.includes(record.id)
          );
        })
      );
    };
    expect(() => createGameModule(changed, { ...rules, validateStationMembership })).toThrow('module policy');
    const changedScope = structuredClone(definition);
    changedScope.lifecycle.mutableStationRecordIds = changedScope.lifecycle.mutableStationRecordIds.filter(
      id => id !== south
    );
    expect(() => createGameModule(changedScope, { ...rules, validateStationMembership })).toThrow('module policy');
    expect(createGameModule(definition, { ...rules, validateStationMembership }).definition.id).toBe('demo');
  });

  it.each(['omitted sibling', 'wrong value', 'foreign callback record', 'duplicate callback record'])(
    'rejects %s before paid publication',
    failure => {
      const { store } = setup({
        resolveStationMembership: context => {
          const updates = rules.resolveStationMembership!(context);
          if (failure === 'foreign callback record')
            return [...updates, { stationRecordId: 'foreign-record', present: false }];
          if (failure === 'duplicate callback record') return [...updates, updates[0]!];
          return updates;
        },
        resolveLifecycleHit: context => {
          const result = rules.resolveLifecycleHit!(context)!;
          if (context.actor.remainingStrength > 0) return result;
          if (failure === 'omitted sibling')
            return { ...result, stationMembershipUpdates: result.stationMembershipUpdates.slice(0, 1) };
          if (failure === 'wrong value')
            return {
              ...result,
              stationMembershipUpdates: result.stationMembershipUpdates.map(entry => ({ ...entry, present: true })),
            };
          return result;
        },
      });
      select(store, north);
      shoot(store, 2);
      ready(store);
      const before = store.getState().world;
      let publications = 0;
      const unsubscribe = store.subscribe(() => {
        publications += 1;
      });
      expect(() => store.getState().advanceWorld(fire)).toThrow();
      unsubscribe();
      expect(publications).toBe(0);
      expect(store.getState().world).toBe(before);
    }
  );

  it('clears older generated targets on the second death and consumes each settlement once', () => {
    const { game, store } = setup({
      resolveLifecycleHit: context => {
        const result = rules.resolveLifecycleHit!(context)!;
        return {
          ...result,
          spawns: result.spawns.map(spawn => ({
            ...spawn,
            targetEntityId: context.stationSlots.find(id => id !== null && id !== context.actor.id) ?? null,
          })),
        };
      },
    });
    const survivor = select(store, south);
    shoot(store, 1);
    select(store, north);
    shoot(store, 3);
    const older = store.getState().world!.entities.filter(entity => entity.kind === 'npc-ship');
    expect(older.every(actor => actor.navigation.targetEntityId === survivor.id)).toBe(true);
    select(store, south);
    shoot(store, 2);
    ready(store);
    const before = store.getState().world!;
    const player = selectPlayerEntity(before);
    const vessel = game.catalog.getShipDefinition(player.definitionId)!;
    const weapon = game.catalog.getWeaponDefinition(player.armament.weaponDefinitionId!)!;
    const sequence = player.armament.shotSequence + 1;
    const prepared = prepareLifecycleHit(
      before,
      {
        ...player.armament,
        shotSequence: sequence,
        lastAcceptedShot: {
          sequence,
          weaponDefinitionId: weapon.id,
          targetEntityId: survivor.id,
          tick: before.tick + 1,
        },
      },
      vessel,
      weapon,
      player.location.position,
      before.cameraZoom,
      game.rules,
      game.catalog,
      game.definition.systems,
      game.definition.lifecycle
    )!;
    shoot(store, 1);
    const after = store.getState().world!;
    expect(
      older.every(actor =>
        after.entities.some(
          entity => entity.id === actor.id && entity.kind === 'npc-ship' && entity.navigation.targetEntityId === null
        )
      )
    ).toBe(true);
    expect(after.lifecycle.activeStationVisit!.settledStationRecordIds).toEqual([north, south]);
    expect(() => applyLifecycleHit(after, prepared, game.catalog)).toThrow('already been consumed');
    expect(
      prepareLifecycleHit(
        after,
        selectPlayerEntity(after).armament,
        vessel,
        weapon,
        player.location.position,
        after.cameraZoom,
        game.rules,
        game.catalog,
        game.definition.systems,
        game.definition.lifecycle
      )
    ).toBeNull();
    expect(store.getState().world).toBe(after);
  });

  it('rejects actor removal, slot compaction, recycled identities and historical allocator truncation', () => {
    const { store } = setup();
    const entry = store.getState().captureSaveSnapshot();
    const first = select(store, north);
    shoot(store, 3);
    const oneDeath = store.getState().captureSaveSnapshot();
    select(store, south);
    shoot(store, 4);
    const twoDeaths = store.getState().captureSaveSnapshot();
    // JSON clones are deliberately untrusted malformed boundary inputs.
    const mutations: readonly [typeof oneDeath, (save: any) => void][] = [
      [
        oneDeath,
        save => {
          save.world.entities = save.world.entities.filter((actor: any) => actor.kind !== 'station');
          save.world.lifecycle.stationSpawnSlots = [null, null, null];
        },
      ],
      [
        oneDeath,
        save => {
          save.world.lifecycle.stationSpawnSlots.splice(1, 1);
        },
      ],
      [
        oneDeath,
        save => {
          save.world.entities.push(entry.world.entities.find(actor => actor.id === first.id));
          save.world.lifecycle.stationSpawnSlots[1] = first.id;
        },
      ],
      [
        oneDeath,
        save => {
          save.world.entities.find((actor: any) => actor.kind === 'npc-ship').id = first.id;
        },
      ],
      [
        oneDeath,
        save => {
          save.world.lifecycle.activeStationVisit.settledStationRecordIds = [];
        },
      ],
      [
        oneDeath,
        save => {
          save.world.lifecycle.activeStationVisit.entryMembershipOverrides =
            save.world.lifecycle.stationMembershipOverrides;
        },
      ],
      [
        oneDeath,
        save => {
          save.world.lifecycle.activeStationVisit.settledStationRecordIds.push(north);
        },
      ],
      [
        oneDeath,
        save => {
          save.world.lifecycle.activeStationVisit.settledStationRecordIds.push('array-record');
        },
      ],
      [
        oneDeath,
        save => {
          save.world.lifecycle.activeStationVisit = null;
        },
      ],
      [
        oneDeath,
        save => {
          save.world.lifecycle.stationMembershipOverrides = [{ stationRecordId: north, present: false }];
        },
      ],
      [
        oneDeath,
        save => {
          save.world.lifecycle.activeStationVisit.entryMembershipOverrides = [
            { stationRecordId: north, present: false },
          ];
        },
      ],
      [
        entry,
        save => {
          save.world.lifecycle.activeStationVisit.entryMembershipOverrides = [
            { stationRecordId: north, present: true },
          ];
        },
      ],
      [
        oneDeath,
        save => {
          const survivor = save.world.entities.find((actor: any) => actor.kind === 'station');
          const priorId = survivor.id;
          survivor.id = 'entity-99';
          save.world.lifecycle.stationSpawnSlots = save.world.lifecycle.stationSpawnSlots.map((id: string | null) =>
            id === priorId ? survivor.id : id
          );
          save.world.nextEntitySequence = 100;
        },
      ],
      [
        twoDeaths,
        save => {
          save.world.entities = save.world.entities.filter((actor: any) => actor.kind !== 'npc-ship');
          save.world.nextEntitySequence = 4;
        },
      ],
      [
        twoDeaths,
        save => {
          save.world.lifecycle.stationMembershipOverrides = [
            { stationRecordId: north, present: false },
            { stationRecordId: south, present: false },
          ];
        },
      ],
    ];
    mutations.forEach(([baseline, mutate]) => {
      const forged = JSON.parse(JSON.stringify(baseline));
      mutate(forged);
      const before = store.getState().world;
      expect(() => store.getState().restoreSaveSnapshot(forged)).toThrow();
      expect(store.getState().world).toBe(before);
      expect(store.getState().captureSaveSnapshot()).toEqual(twoDeaths);
    });
    expect(Object.isFrozen(twoDeaths.world.lifecycle.activeStationVisit)).toBe(true);
    expect(Object.isFrozen(twoDeaths.world.lifecycle.activeStationVisit!.entryMembershipOverrides)).toBe(true);
    expect(Object.isFrozen(twoDeaths.world.lifecycle.activeStationVisit!.settledStationRecordIds)).toBe(true);
  });

  it.each([1, 2])('retains %i settled actors on active reload and rebuilds a fresh visit after travel', deathCount => {
    const { game, store } = setup();
    select(store, north);
    shoot(store, 3);
    if (deathCount === 2) {
      select(store, south);
      shoot(store, 4);
    }
    if (deathCount === 1) select(store, south);
    const saved = store.getState().captureSaveSnapshot();
    const visit = saved.world.lifecycle.activeStationVisit!;
    expect(visit.entryMembershipOverrides).toEqual([]);
    expect(visit.settledStationRecordIds).toEqual(deathCount === 1 ? [north] : [north, south]);
    expect(saved.world.lifecycle.stationSpawnSlots).toEqual(
      deathCount === 1 ? [null, null, 'entity-4'] : [null, null, null]
    );
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(saved)));
    expect(store.getState().captureSaveSnapshot()).toEqual(saved);
    store.getState().selectDestination({ destinationSystemId: 1 });
    const departure = store.getState().world!;
    const failedArrival = store.getState().travelToSelectedDestination()!;
    expect(failedArrival.lifecycle.activeStationVisit).toBeNull();
    store.getState().rollbackFailedTravel(failedArrival);
    expect(store.getState().world).toBe(departure);
    expect(departure.lifecycle.activeStationVisit).toEqual(visit);
    const away = store.getState().travelToSelectedDestination()!;
    store.getState().finishTravel(away);
    const restored = createAppStore(game);
    restored.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot())));
    restored.getState().selectDestination({ destinationSystemId: 4 });
    const returned = restored.getState().travelToSelectedDestination()!;
    restored.getState().finishTravel(returned);
    expect(returned.lifecycle.activeStationVisit).toEqual({
      entryMembershipOverrides: saved.world.lifecycle.stationMembershipOverrides,
      settledStationRecordIds: [],
    });
    const stations = returned.entities.filter(actor => actor.kind === 'station');
    expect(stations.map(actor => actor.combat!.recordId)).toEqual(deathCount === 1 ? [] : [north, south]);
    expect(stations.map(actor => actor.combat!.strength)).toEqual(deathCount === 1 ? [] : [13, 17]);
    expect(stations.every(actor => Number(actor.id.slice('entity-'.length)) >= saved.world.nextEntitySequence)).toBe(
      true
    );
    expect(returned.lifecycle.stationSpawnSlots).toEqual([null, ...stations.map(actor => actor.id)]);
    expect(returned.selectedTargetEntityId).toBeNull();
    expect(returned.entities.some(actor => actor.kind === 'npc-ship')).toBe(false);
    const revisit = restored.getState().captureSaveSnapshot();
    restored.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(revisit)));
    expect(restored.getState().captureSaveSnapshot()).toEqual(revisit);
    expect(saved.world.lifecycle.activeStationVisit).toEqual(visit);
  });
});
