/** Travel failures must preserve active alias history independently of durable
 * membership. These fixtures reach both histories through actual paid shots. */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import data from '../../modules/demo/public/game/module.json';
import { createAppStore, type AppStore } from '../../src/app/app-store';
import { createTravelLifecycle } from '../../src/app/travel-lifecycle';
import { prepareTravelScene } from '../../src/app/travel-scene-preparation';
import { createGameModule } from '../../src/content/game-module';
import type { SaveSnapshot } from '../../src/persistence/save-snapshot';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { rules } from '../fixtures/quiet-demo-rules';
import { createTestScenes } from '../fixtures/spatial-presentation';

vi.mock('../../src/app/travel-scene-preparation', () => ({ prepareTravelScene: vi.fn() }));
const prepare = vi.mocked(prepareTravelScene);
const game = createGameModule(data, rules);
const pair = ['weft-north-record', 'weft-south-record'];
const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};
const snapshots: SaveSnapshot[] = [];

/** Advance ordinary fixed ticks until exactly the requested shots are paid. */
function shoot(store: AppStore, recordId: string, count: number) {
  const actor = store
    .getState()
    .world!.entities.find(entity => entity.kind === 'station' && entity.combat?.recordId === recordId)!;
  store.getState().selectTarget(actor.id);
  const sequence = selectPlayerEntity(store.getState().world!).armament.shotSequence + count;
  expect(
    Array.from({ length: 100 }).some(() => {
      if (selectPlayerEntity(store.getState().world!).armament.shotSequence === sequence) return true;
      store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true });
      return false;
    })
  ).toBe(true);
}

beforeAll(() => {
  const store = createAppStore(game);
  store.getState().startGame('paired-survey');
  shoot(store, pair[1]!, 1);
  shoot(store, pair[0]!, 3);
  // Keep the independently damaged survivor selected across failure/rollback.
  const survivor = store.getState().world!.entities.find(entity => entity.kind === 'station')!;
  store.getState().selectTarget(survivor.id);
  snapshots.push(store.getState().captureSaveSnapshot());
  shoot(store, pair[1]!, 3);
  snapshots.push(store.getState().captureSaveSnapshot());
  expect(snapshots.map(save => save.world.lifecycle.stationMembershipOverrides.length)).toEqual([2, 0]);
  expect(snapshots.map(save => save.world.lifecycle.activeStationVisit!.settledStationRecordIds.length)).toEqual([
    1, 2,
  ]);
});

afterEach(() => {
  vi.resetAllMocks();
});

describe.each([0, 1])('alias divergence travel state %i', index => {
  it.each(['preload rejection', 'pending disposal', 'destination view error'] as const)(
    'restores exact history after %s, retries once and revisits durable membership',
    async failure => {
      const store = createAppStore(game);
      store.getState().restoreSaveSnapshot(snapshots[index]!);
      store.getState().selectDestination({ destinationSystemId: 1 });
      const source = store.getState().world!;
      const saved = store.getState().captureSaveSnapshot();
      const lifecycle = createTravelLifecycle(
        store,
        game,
        { departureDurationMs: 0 },
        vi.fn(),
        createTestScenes(game, store)
      );
      let finish: ((ready: boolean) => void) | undefined;
      if (failure === 'preload rejection') prepare.mockRejectedValueOnce(new Error('Offline'));
      if (failure === 'pending disposal')
        prepare.mockImplementationOnce(
          () =>
            new Promise(resolve => {
              finish = resolve;
            })
        );
      if (failure === 'destination view error') prepare.mockResolvedValueOnce(true);
      lifecycle.depart();
      if (failure === 'pending disposal') {
        expect(lifecycle.getSnapshot().phase).toBe('loading');
        lifecycle.dispose();
        lifecycle.activate();
        finish!(true);
      }
      await flush();
      if (failure === 'destination view error') {
        expect(lifecycle.getSnapshot().phase).toBe('arriving');
        expect(() => store.getState().captureSaveSnapshot()).toThrow('Travel must finish');
        lifecycle.onViewError(new Error('Device lost'), 1);
      }
      expect(lifecycle.getSnapshot()).toMatchObject({ phase: 'ready', travel: null });
      expect(store.getState().world).toBe(source);
      expect(store.getState().world!.lifecycle.activeStationVisit).toBe(source.lifecycle.activeStationVisit);
      expect(store.getState().captureSaveSnapshot()).toEqual(saved);

      prepare.mockResolvedValue(true);
      lifecycle.depart();
      await flush();
      expect(lifecycle.getSnapshot().phase).toBe('arriving');
      const arrival = store.getState().world;
      lifecycle.onViewReady(1);
      lifecycle.onViewReady(1);
      expect(store.getState().world).toBe(arrival);
      expect(() => store.getState().captureSaveSnapshot()).not.toThrow();
      lifecycle.dismiss();
      expect(lifecycle.isBusy()).toBe(false);
      expect(store.getState().world!.lifecycle.systemStanding).toEqual(source.lifecycle.systemStanding);
      expect(store.getState().world!.lifecycle.stationMembershipOverrides).toEqual(
        source.lifecycle.stationMembershipOverrides
      );

      store.getState().selectDestination({ destinationSystemId: 4 });
      lifecycle.depart();
      await flush();
      lifecycle.onViewReady(4);
      lifecycle.dismiss();
      const returned = store.getState().captureSaveSnapshot().world;
      const aliases = returned.entities.filter(entity => entity.kind === 'station');
      expect(aliases).toHaveLength(index === 0 ? 0 : 2);
      expect(aliases.every(actor => actor.combat!.strength === actor.combat!.maximumStrength)).toBe(true);
      expect(returned.lifecycle.activeStationVisit!.settledStationRecordIds).toEqual([]);
      expect(returned.lifecycle.systemStanding).toEqual(source.lifecycle.systemStanding);
      expect(returned.entities.filter(entity => entity.kind === 'npc-ship')).toEqual([]);
      lifecycle.dispose();
    }
  );

  it('refuses the module departure before preload without changing the visit or save', () => {
    const refusing = createGameModule(data, { ...rules, canDepart: () => false });
    const store = createAppStore(refusing);
    store.getState().restoreSaveSnapshot(snapshots[index]!);
    store.getState().selectDestination({ destinationSystemId: 1 });
    const source = store.getState().world;
    const saved = store.getState().captureSaveSnapshot();
    const lifecycle = createTravelLifecycle(
      store,
      refusing,
      { departureDurationMs: 0 },
      vi.fn(),
      createTestScenes(refusing, store)
    );
    lifecycle.depart();
    expect(prepare).not.toHaveBeenCalled();
    expect(lifecycle.getSnapshot()).toMatchObject({ phase: 'ready', travel: null, errorKind: 'departure' });
    expect(store.getState().world).toBe(source);
    expect(store.getState().captureSaveSnapshot()).toEqual(saved);
    lifecycle.dispose();
  });
});
