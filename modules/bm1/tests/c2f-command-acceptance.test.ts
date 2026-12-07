/** Independent public-command Earth acceptance against original strengths. */
import { beforeAll, describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import type { SaveSnapshot } from '@engine/persistence/save-snapshot';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import { advancePilot, createFundedEarthGame, destroyThroughCommands } from './c2f-acceptance-pilot';
import { nonEncounterNpcs, withoutEncounterShips } from './population';

const game = createFundedEarthGame();
let initial: SaveSnapshot, preFinal: SaveSnapshot, expanded: SaveSnapshot;
beforeAll(() => {
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  initial = store.getState().captureSaveSnapshot();
  const target = initial.world.entities.find(
    entity => entity.kind === 'station' && entity.stationId === 'earth-stardock-alpha'
  )!;
  destroyThroughCommands(store, game, target.id, true);
  preFinal = store.getState().captureSaveSnapshot();
  destroyThroughCommands(store, game, target.id);
  expanded = store.getState().captureSaveSnapshot();
  // C10b: the unchanged 1,000 paid-shot campaign now executes all NPC source
  // decisions and incoming fire. Measured four-worker setup exceeded 60 seconds;
  // retain its real command loop and every assertion with an explicit 120s bound.
}, 120000);

describe('C2f real Earth command continuation', () => {
  it('pays1000 original shots, retains encounter, changes exactly eight standings and preserves immutable5700', () => {
    expect(withoutEncounterShips(initial.world)).toHaveLength(19);
    expect(initial.world.entities.filter(entity => entity.kind === 'station')).toHaveLength(16);
    expect(selectPlayerEntity(preFinal.world).armament.shotSequence).toBe(999);
    expect(selectPlayerEntity(expanded.world).armament.shotSequence).toBe(1000);
    expect(withoutEncounterShips(expanded.world)).toHaveLength(19);
    const npcs = nonEncounterNpcs(expanded.world);
    expect(npcs).toHaveLength(2);
    expect(npcs.find(entity => !entity.generation)?.definitionId).toBe(7);
    expect(npcs.find(entity => !entity.generation)?.tradeOffer).toEqual(nonEncounterNpcs(initial.world)[0]!.tradeOffer);
    expect(npcs.find(entity => entity.generation)?.generation?.name).toMatch(/^ISS /);
    const prior = new Map(initial.world.lifecycle.systemStanding.map(entry => [entry.systemId, entry.value]));
    expect(expanded.world.lifecycle.systemStanding.map(entry => entry.systemId)).toEqual(
      Array.from({ length: 51 }, (_, index) => index + 1)
    );
    expanded.world.lifecycle.systemStanding.forEach(entry => {
      if (entry.systemId === 1) {
        expect(entry.value).toBeLessThan(0);
        return;
      }
      const alliedScope = [2, 3, 4, 5, 7, 8, 9].includes(entry.systemId);
      expect(entry.value).toBe(prior.get(entry.systemId)! - (alliedScope ? 1 : 0));
    });
    expect(expanded.world.lifecycle.systemStrength).toEqual(initial.world.lifecycle.systemStrength);
    expect(game.definition.systems.find(system => system.id === 1)!.initialStrength).toBe(5700);
    expect(selectPlayerEntity(expanded.world).feedback.communication).toBeNull();
    expect(expanded.world.lifecycle.stationSpawnSlots).toHaveLength(17);
    expect(expanded.world.lifecycle.stationSpawnSlots![1]).toBeNull();
  });

  it('roundtrips active state, exact readiness rollback and17actor revisit; ordinary fresh arrival has18', () => {
    const store = createAppStore(game);
    store.getState().restoreSaveSnapshot(expanded);
    expect(store.getState().world).toEqual(expanded.world);
    store.getState().selectDestination({ destinationSystemId: 12 });
    const origin = store.getState().world;
    const candidate = store.getState().travelToSelectedDestination()!;
    store.getState().rollbackFailedTravel(candidate);
    expect(store.getState().world).toBe(origin);
    const retry = store.getState().travelToSelectedDestination()!;
    expect(retry).toEqual(candidate);
    store.getState().finishTravel(retry);
    store.getState().restoreSaveSnapshot(store.getState().captureSaveSnapshot());
    store.getState().selectDestination({ destinationSystemId: 1 });
    const revisit = store.getState().travelToSelectedDestination()!;
    store.getState().finishTravel(revisit);
    expect(withoutEncounterShips(revisit)).toHaveLength(17);
    expect(revisit.lifecycle.systemStanding).toEqual(expanded.world.lifecycle.systemStanding);
    expect(revisit.lifecycle.stationSpawnSlots).toHaveLength(16);
    store.getState().restoreSaveSnapshot(initial);
    [12, 1].forEach(destinationSystemId => {
      store.getState().selectDestination({ destinationSystemId });
      store.getState().finishTravel(store.getState().travelToSelectedDestination()!);
    });
    expect(withoutEncounterShips(store.getState().world!)).toHaveLength(18);
  });

  it('accepts paid damage to a newly mutable Earth row and rejects impossible station saves atomically', () => {
    const store = createAppStore(game);
    store.getState().restoreSaveSnapshot(initial);
    const station = initial.world.entities.find(
      entity => entity.kind === 'station' && entity.combat?.recordId === 'bm1-station-record-004'
    );
    if (!station || station.kind !== 'station') throw Error('Missing Earth record4');
    store.getState().selectTarget(station.id);
    const shot = Array.from({ length: 3000 }).some(() => {
      if (selectPlayerEntity(store.getState().world!).armament.shotSequence === 1) return true;
      advancePilot(store, game, station.id);
      return false;
    });
    expect(shot).toBe(true);
    const damaged = store.getState().world!.entities.find(entity => entity.id === station.id);
    expect(damaged?.kind === 'station' && damaged.combat!.strength).toBe(station.combat!.strength - 3);
    [
      (actor: any) => {
        actor.combat.strength = station.combat!.maximumStrength + 1;
      },
      (actor: any) => {
        actor.combat.recordId = 'bm1-station-record-005';
      },
    ].forEach(corruptActor => {
      const corrupt = structuredClone(initial) as any;
      corruptActor(corrupt.world.entities.find((entity: any) => entity.id === station.id));
      const before = store.getState().world;
      expect(() => store.getState().restoreSaveSnapshot(corrupt)).toThrow();
      expect(store.getState().world).toBe(before);
    });
  });

  it('rejects an invalid eighth scoped effect after seven valid updates with zero publication', () => {
    [999, Infinity].forEach(invalid => {
      const broken = createGameModule(game.definition, {
        ...game.rules,
        resolveLifecycleHit: context => {
          const result = game.rules.resolveLifecycleHit!(context)!;
          if (context.actor.remainingStrength > 0) return result;
          expect(result.standingUpdates).toHaveLength(8);
          const updates = result.standingUpdates.map(entry => ({ ...entry }));
          if (invalid === Infinity) updates[7]!.value = invalid;
          if (invalid !== Infinity) updates[7]!.systemId = invalid;
          return { ...result, standingUpdates: updates };
        },
      });
      const store = createAppStore(broken);
      store.getState().restoreSaveSnapshot(preFinal);
      const target = preFinal.world.entities.find(
        entity => entity.kind === 'station' && entity.stationId === 'earth-stardock-alpha'
      )!;
      // Reach the final eligibility tick before observing the failed transaction.
      while (selectPlayerEntity(store.getState().world!).armament.cooldownRemainingFrames > 0)
        advancePilot(store, broken, target.id, false);
      const before = store.getState().world;
      let publications = 0;
      const unsubscribe = store.subscribe(() => {
        publications += 1;
      });
      expect(() => advancePilot(store, broken, target.id)).toThrow();
      unsubscribe();
      expect(store.getState().world).toBe(before);
      expect(publications).toBe(0);
    });
  });

  it('rejects prior contracts and corrupt active scope/identity continuation without publication', () => {
    const store = createAppStore(game);
    store.getState().restoreSaveSnapshot(expanded);
    const corruptions = [
      (save: any) => {
        save.module.version = '0.16.0';
      },
      (save: any) => {
        save.module.schemaVersion = 11;
      },
      (save: any) => {
        save.module.rulesApiVersion = 12;
      },
      (save: any) => {
        save.world.lifecycle.systemStanding.pop();
      },
      (save: any) => {
        save.world.lifecycle.systemStanding[7].systemId = 999;
      },
      (save: any) => {
        save.world.lifecycle.systemStanding[7].systemId = 1;
      },
      (save: any) => {
        save.world.lifecycle.systemStanding[7].value = NaN;
      },
      (save: any) => {
        save.world.lifecycle.standingStartId = 'vulcan-explorer';
      },
      (save: any) => {
        save.world.lifecycle.stationSpawnSlots = [null];
      },
      (save: any) => {
        save.world.entities.find((entity: any) => entity.generation).generation.name = 'ISS impossible';
      },
      (save: any) => {
        save.world.lifecycle.stationMembershipOverrides.push({
          stationRecordId: 'bm1-station-record-004',
          present: false,
        });
      },
    ];
    corruptions.forEach(corrupt => {
      const save = structuredClone(expanded);
      corrupt(save);
      const before = store.getState().world;
      let publications = 0;
      const unsubscribe = store.subscribe(() => {
        publications += 1;
      });
      expect(() => store.getState().restoreSaveSnapshot(save)).toThrow();
      unsubscribe();
      expect(store.getState().world).toBe(before);
      expect(publications).toBe(0);
    });
  });
});
