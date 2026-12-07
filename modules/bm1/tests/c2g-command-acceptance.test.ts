/** Real paid PS-102 commands integrate source policy, active saves and original
 * read models. C10b adds isolated player hull in the funded pilot fixture;
 * NPC/source stats, initial energy, positions and334-hit damage remain unchanged.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { createAppStore, type AppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import type { SaveSnapshot } from '@engine/persistence/save-snapshot';
import { selectPlayerEntity, type WorldState } from '@engine/simulation/model/world-state';
import { selectPlanetContactView, selectSelectedContactView } from '@engine/ui/contact-selector';
import { selectSelectedTargetView } from '@engine/ui/selected-target-selector';
import { selectSystemStandingView } from '@engine/ui/system-standing-view';
import { createContactReadModel } from '../features/contact/ui/contact-read-model';
import { localPrestigeText } from '../shell/hud/standing-read-model';
import { createTacticalReadModel } from '../shell/tactical/tactical-read-model';
import { advancePilot, createFundedEarthGame, destroyThroughCommands } from './c2f-acceptance-pilot';
import { nonEncounterNpcs } from './population';

const game = createFundedEarthGame();
const pair = ['bm1-station-record-012', 'bm1-station-record-014'];
function station(world: WorldState, recordId: string) {
  const actor = world.entities.find(entity => entity.kind === 'station' && entity.combat?.recordId === recordId);
  if (!actor || actor.kind !== 'station') throw new Error('Missing reviewed station ' + recordId);
  return actor;
}
/** The actual navigation/energy/cooldown loop must advance sequentially. */
function oneShot(store: AppStore, targetId: string) {
  store.getState().selectTarget(targetId);
  const sequence = selectPlayerEntity(store.getState().world!).armament.shotSequence;
  const reached = Array.from({ length: 3000 }).some(() => {
    if (selectPlayerEntity(store.getState().world!).armament.shotSequence > sequence) return true;
    advancePilot(store, game, targetId);
    return false;
  });
  expect(reached).toBe(true);
}

describe.each([pair, [...pair].reverse()].map(order => ({ order })))('C2g actual PS-102 order$order', ({ order }) => {
  let initial: SaveSnapshot, first: SaveSnapshot, preSecond: SaveSnapshot, second: SaveSnapshot;
  beforeAll(() => {
    const store = createAppStore(game);
    store.getState().startGame('earth-officer');
    initial = store.getState().captureSaveSnapshot();
    const firstActor = station(initial.world, order[0]!),
      survivor = station(initial.world, order[1]!);
    oneShot(store, survivor.id);
    destroyThroughCommands(store, game, firstActor.id);
    store.getState().selectTarget(survivor.id);
    first = store.getState().captureSaveSnapshot();
    destroyThroughCommands(store, game, survivor.id, true);
    preSecond = store.getState().captureSaveSnapshot();
    destroyThroughCommands(store, game, survivor.id);
    second = store.getState().captureSaveSnapshot();
    // C10b: each unchanged 668-shot setup now advances all NPC combat decisions.
    // Four-worker runs measured >60s; preserve every command/assertion with 180s.
  }, 180000);

  it('pays334 shots per distinct actor and retains the independently damaged negative-row survivor', () => {
    expect(selectPlayerEntity(first.world).armament.shotSequence).toBe(335);
    expect(selectPlayerEntity(preSecond.world).armament.shotSequence).toBe(667);
    expect(selectPlayerEntity(second.world).armament.shotSequence).toBe(668);
    expect(station(first.world, order[1]!).combat!.strength).toBe(997);
    expect(station(preSecond.world, order[1]!).combat!.strength).toBe(1);
    expect(first.world.lifecycle.stationMembershipOverrides).toEqual(
      pair.map(stationRecordId => ({ stationRecordId, present: false }))
    );
    expect(second.world.lifecycle.stationMembershipOverrides).toEqual([]);
    expect(first.world.lifecycle.activeStationVisit!.settledStationRecordIds).toEqual([order[0]]);
    expect(second.world.lifecycle.activeStationVisit!.settledStationRecordIds).toEqual(order);
    expect(first.world.entities.filter(entity => entity.kind === 'station')).toHaveLength(15);
    expect(second.world.entities.filter(entity => entity.kind === 'station')).toHaveLength(14);
    expect(first.world.entities.filter(entity => entity.kind === 'npc-ship' && entity.generation)).toHaveLength(1);
    expect(second.world.entities.filter(entity => entity.kind === 'npc-ship' && entity.generation)).toHaveLength(2);
    [first, second].forEach(snapshot => {
      expect(snapshot.world.lifecycle.stationSpawnSlots).toHaveLength(17);
      expect(snapshot.world.lifecycle.systemStrength).toEqual(initial.world.lifecycle.systemStrength);
      expect(selectPlayerEntity(snapshot.world).feedback.communication).toBeNull();
    });
    expect(first.world.lifecycle.stationSpawnSlots![Number(order[0]!.slice(-3)) - 2]).toBeNull();
    expect(second.world.lifecycle.stationSpawnSlots![Number(order[1]!.slice(-3)) - 2]).toBeNull();
    expect(second.world.selectedTargetEntityId).toBeNull();
    const beforeScopes = initial.world.lifecycle.systemStanding;
    second.world.lifecycle.systemStanding
      .filter(entry => entry.systemId !== 1)
      .forEach(entry => {
        const alliedScope = [2, 3, 4, 5, 7, 8, 9].includes(entry.systemId);
        expect(entry.value).toBe(
          beforeScopes.find(prior => prior.systemId === entry.systemId)!.value - (alliedScope ? 2 : 0)
        );
      });
  });

  it('feeds original tactical/contact/HUD consumers from the retained actor and actual scalar', () => {
    const store = createAppStore(game);
    store.getState().restoreSaveSnapshot(first);
    expect(store.getState().captureSaveSnapshot()).toEqual(first);
    const target = selectSelectedTargetView(store.getState());
    expect(target?.id).toBe(station(first.world, order[1]!).id);
    const tactical = createTacticalReadModel(target, game.definition);
    expect(tactical).toMatchObject({ asset: 'target-pic-86.svg', disabled: false });
    expect(tactical!.coverPercent).toBeCloseTo(0.3, 10);
    const contact = createContactReadModel(selectSelectedContactView(store.getState())!, game.definition);
    expect(contact.asset).toBe('contact-station-86.svg');
    expect(contact.texts.stationname).toMatch(/^PS-102 - /);
    expect(
      createContactReadModel(selectPlanetContactView(store.getState(), game.definition)!, game.definition).texts
        .strength
    ).toBe('Strength: 5700');
    const standing = selectSystemStandingView(store.getState())!;
    expect(localPrestigeText(standing)).toBe(`Local Prestige: ${Math.floor(standing.value)}%`);
    store.getState().restoreSaveSnapshot(preSecond);
    expect(createTacticalReadModel(selectSelectedTargetView(store.getState()), game.definition)).toMatchObject({
      coverPercent: 99.9,
      disabled: true,
    });
  });

  it('reloads active divergence exactly, rolls back failed readiness and rebuilds only from durable membership', () => {
    const store = createAppStore(game);
    [first, second].forEach((snapshot, index) => {
      store.getState().restoreSaveSnapshot(snapshot);
      expect(store.getState().captureSaveSnapshot()).toEqual(snapshot);
      const deadId = station(initial.world, order[0]!).id,
        before = store.getState().world;
      expect(() => store.getState().selectTarget(deadId)).toThrow();
      expect(store.getState().world).toBe(before);
      store.getState().selectDestination({ destinationSystemId: 12 });
      const origin = store.getState().world,
        candidate = store.getState().travelToSelectedDestination()!;
      store.getState().rollbackFailedTravel(candidate);
      expect(store.getState().world).toBe(origin);
      const retry = store.getState().travelToSelectedDestination()!;
      expect(retry).toEqual(candidate);
      store.getState().finishTravel(retry);
      store.getState().restoreSaveSnapshot(store.getState().captureSaveSnapshot());
      store.getState().selectDestination({ destinationSystemId: 1 });
      store.getState().finishTravel(store.getState().travelToSelectedDestination()!);
      const returned = store.getState().world!;
      const aliases = returned.entities.filter(
        entity => entity.kind === 'station' && pair.includes(entity.combat!.recordId)
      );
      expect(aliases).toHaveLength(index === 0 ? 0 : 2);
      expect(aliases.every(actor => actor.kind === 'station' && actor.combat!.strength === 1000)).toBe(true);
      expect(returned.lifecycle.stationSpawnSlots).toHaveLength(index === 0 ? 15 : 17);
      expect(returned.lifecycle.activeStationVisit!.settledStationRecordIds).toEqual([]);
      expect(nonEncounterNpcs(returned)).toEqual([]);
      expect(returned.lifecycle.systemStanding).toEqual(snapshot.world.lifecycle.systemStanding);
    });
  });

  it('rejects forged active/durable witnesses and late standing failure with no atomic publication', () => {
    const store = createAppStore(game);
    store.getState().restoreSaveSnapshot(first);
    const corruptions = [
      (save: any) => {
        save.world.lifecycle.stationMembershipOverrides = [];
      },
      (save: any) => {
        save.world.lifecycle.activeStationVisit.settledStationRecordIds = [];
      },
      (save: any) => {
        save.world.lifecycle.activeStationVisit.settledStationRecordIds.push(order[0]);
      },
      (save: any) => {
        save.world.lifecycle.activeStationVisit.entryMembershipOverrides = [
          { stationRecordId: pair[0], present: false },
        ];
      },
      (save: any) => {
        save.world.lifecycle.stationSpawnSlots[Number(order[0]!.slice(-3)) - 2] = station(initial.world, order[0]!).id;
      },
    ];
    corruptions.forEach(corrupt => {
      const input = structuredClone(first);
      corrupt(input);
      const before = store.getState().world;
      expect(() => store.getState().restoreSaveSnapshot(input)).toThrow();
      expect(store.getState().world).toBe(before);
    });
    const broken = createGameModule(game.definition, {
      ...game.rules,
      resolveLifecycleHit: context => {
        const result = game.rules.resolveLifecycleHit!(context)!;
        if (context.actor.remainingStrength > 0) return result;
        expect(result.stationMembershipUpdates).toEqual(
          pair.map(stationRecordId => ({ stationRecordId, present: true }))
        );
        return {
          ...result,
          standingUpdates: result.standingUpdates.map((entry, index) =>
            index === 7 ? { ...entry, systemId: 999 } : entry
          ),
        };
      },
    });
    const failing = createAppStore(broken);
    failing.getState().restoreSaveSnapshot(preSecond);
    const target = station(preSecond.world, order[1]!);
    while (selectPlayerEntity(failing.getState().world!).armament.cooldownRemainingFrames > 0)
      advancePilot(failing, broken, target.id, false);
    const before = failing.getState().world;
    let publications = 0;
    const unsubscribe = failing.subscribe(() => {
      publications += 1;
    });
    expect(() => advancePilot(failing, broken, target.id)).toThrow();
    unsubscribe();
    expect(failing.getState().world).toBe(before);
    expect(publications).toBe(0);
    // Retry on an unmodified rules module consumes exactly the independent death.
    store.getState().restoreSaveSnapshot(failing.getState().captureSaveSnapshot());
    destroyThroughCommands(store, game, target.id);
    expect(store.getState().world!.lifecycle.stationMembershipOverrides).toEqual([]);
    expect(store.getState().world!.lifecycle.activeStationVisit!.settledStationRecordIds).toEqual(order);
  });
});
