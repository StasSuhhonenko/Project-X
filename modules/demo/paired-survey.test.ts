/** A separately authored reversible lease proves the shared visit capability. */
import { describe, expect, it } from 'vitest';
import { createAppStore, type AppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { IDLE_PLAYER_CONTROLS } from '@engine/simulation/commands/player-controls';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import definition from './public/game/module.json';
import { rules as demoRules } from './rules';

// This archival lease scenario deliberately has no independent visit traffic.
const rules = { ...demoRules, createVisitEncounter: undefined };

const fire = { ...IDLE_PLAYER_CONTROLS, firePrimary: true };
const pair = ['weft-north-record', 'weft-south-record'];
function setup(overrides: Partial<typeof rules> = {}) {
  const game = createGameModule(definition, { ...rules, ...overrides }),
    store = createAppStore(game);
  store.getState().startGame('paired-survey');
  return { game, store };
}
/** Sequential public commands respect the authored four-frame pulse cooldown. */
function shoot(store: AppStore, count: number) {
  const until = selectPlayerEntity(store.getState().world!).armament.shotSequence + count;
  const reached = Array.from({ length: 100 }).some(() => {
    if (selectPlayerEntity(store.getState().world!).armament.shotSequence === until) return true;
    store.getState().advanceWorld(fire);
    return false;
  });
  expect(reached).toBe(true);
}
function revisit(store: AppStore) {
  [1, 4].forEach(destinationSystemId => {
    store.getState().selectDestination({ destinationSystemId });
    store.getState().finishTravel(store.getState().travelToSelectedDestination()!);
  });
}

describe('independent paired archival lease', () => {
  it('rejects authored lease defaults and capabilities that disagree with its policy', () => {
    const changes = [
      (content: typeof definition) => {
        content.lifecycle.stationRecords.find(row => row.id === pair[0])!.initialPresence = false;
      },
      (content: typeof definition) => {
        content.lifecycle.stationRecords
          .filter(row => pair.includes(row.id))
          .forEach(row => {
            row.initialPresence = false;
          });
      },
      (content: typeof definition) => {
        content.lifecycle.mutableStationRecordIds = content.lifecycle.mutableStationRecordIds.filter(
          id => id !== pair[0]
        );
      },
    ];
    changes.forEach(change => {
      const content = structuredClone(definition);
      change(content);
      const before = structuredClone(content);
      expect(() => createGameModule(content, rules)).toThrow();
      expect(content).toEqual(before);
    });
  });

  it.each([pair, [...pair].reverse()].map(order => ({ order })))(
    'retains a negative-row survivor and positive-row dead actors for$order',
    ({ order }) => {
      const { store } = setup();
      const initial = store.getState().world!;
      const actors = order.map(recordId =>
        initial.entities.find(entity => entity.kind === 'station' && entity.combat?.recordId === recordId)!
      );
      expect(actors[0]!.id).not.toBe(actors[1]!.id);
      const labels = definition.systems.find(system => system.id === 4)!.stations.map(station => station.name);
      expect(new Set(labels).size).toBe(2);
      store.getState().selectTarget(actors[1]!.id);
      shoot(store, 1);
      const partial = store.getState().world!.entities.find(entity => entity.id === actors[1]!.id)!;
      store.getState().selectTarget(actors[0]!.id);
      shoot(store, order[0] === pair[0] ? 3 : 4);
      store.getState().selectTarget(actors[1]!.id);
      const first = store.getState().captureSaveSnapshot();
      expect(first.world.lifecycle.stationMembershipOverrides).toEqual(
        pair.map(stationRecordId => ({ stationRecordId, present: false }))
      );
      expect(first.world.entities.find(entity => entity.id === partial.id)).toEqual(partial);
      expect(first.world.selectedTargetEntityId).toBe(partial.id);
      expect(first.world.lifecycle.stationSpawnSlots).toHaveLength(3);
      expect(first.world.lifecycle.stationSpawnSlots!.filter(id => id === null)).toHaveLength(2);
      expect(first.world.entities.filter(entity => entity.kind === 'npc-ship')).toHaveLength(2);
      store.getState().restoreSaveSnapshot(first);
      expect(store.getState().captureSaveSnapshot()).toEqual(first);
      revisit(store);
      expect(store.getState().world!.entities.filter(entity => entity.kind === 'station')).toEqual([]);
      expect(store.getState().world!.lifecycle.stationSpawnSlots).toEqual([null]);
      store.getState().restoreSaveSnapshot(first);
      shoot(store, order[1] === pair[0] ? 2 : 3);
      const second = store.getState().captureSaveSnapshot();
      expect(second.world.lifecycle.stationMembershipOverrides).toEqual([]);
      expect(second.world.entities.filter(entity => entity.kind === 'station')).toEqual([]);
      expect(second.world.lifecycle.stationSpawnSlots).toEqual([null, null, null]);
      expect(second.world.entities.filter(entity => entity.kind === 'npc-ship')).toHaveLength(4);
      expect(selectPlayerEntity(second.world).armament.shotSequence).toBe(7);
      store.getState().restoreSaveSnapshot(second);
      expect(store.getState().captureSaveSnapshot()).toEqual(second);
      revisit(store);
      const rebuilt = store.getState().world!.entities.filter(entity => entity.kind === 'station');
      expect(rebuilt.map(entity => entity.combat!.strength)).toEqual([13, 17]);
      expect(rebuilt.every(entity => !actors.some(actor => actor.id === entity.id))).toBe(true);
      expect(store.getState().world!.entities.filter(entity => entity.kind === 'npc-ship')).toEqual([]);
    }
  );

  it('rejects a late invalid spawn after valid reversible membership with no publication/payment', () => {
    const { store } = setup();
    const target = store
      .getState()
      .world!.entities.find(entity => entity.kind === 'station' && entity.combat!.recordId === pair[0])!;
    store.getState().selectTarget(target.id);
    shoot(store, 2);
    const beforeFinal = store.getState().captureSaveSnapshot();
    const { store: broken } = setup({
      resolveLifecycleHit: context => {
        const result = rules.resolveLifecycleHit!(context)!;
        if (context.actor.remainingStrength > 0) return result;
        expect(result.stationMembershipUpdates).toHaveLength(2);
        return {
          ...result,
          spawns: result.spawns.map((spawn, index) => (index === 1 ? { ...spawn, definitionId: 999 } : spawn)),
        };
      },
    });
    broken.getState().restoreSaveSnapshot(beforeFinal);
    while (selectPlayerEntity(broken.getState().world!).armament.cooldownRemainingFrames > 0)
      broken.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    const prior = broken.getState().world;
    let publications = 0;
    const unsubscribe = broken.subscribe(() => {
      publications += 1;
    });
    expect(() => broken.getState().advanceWorld(fire)).toThrow();
    unsubscribe();
    expect(broken.getState().world).toBe(prior);
    expect(publications).toBe(0);
    const good = setup().store;
    good.getState().restoreSaveSnapshot(broken.getState().captureSaveSnapshot());
    shoot(good, 1);
    expect(good.getState().world!.lifecycle.stationMembershipOverrides).toHaveLength(2);
  });

  it('rejects forged paired signs/visit receipts without replacing the live snapshot', () => {
    const { store } = setup();
    const initial = store.getState().captureSaveSnapshot();
    const corruptions = [
      (save: any) => {
        save.world.lifecycle.stationMembershipOverrides = [{ stationRecordId: pair[0], present: false }];
      },
      (save: any) => {
        save.world.lifecycle.activeStationVisit.settledStationRecordIds = [pair[0], pair[0]];
      },
      (save: any) => {
        save.world.lifecycle.activeStationVisit.entryMembershipOverrides = [
          { stationRecordId: pair[0], present: false },
        ];
      },
      (save: any) => {
        save.world.lifecycle.activeStationVisit = null;
      },
    ];
    corruptions.forEach(corrupt => {
      const input = structuredClone(initial);
      corrupt(input);
      const before = store.getState().world;
      expect(() => store.getState().restoreSaveSnapshot(input)).toThrow();
      expect(store.getState().world).toBe(before);
    });
  });
});
