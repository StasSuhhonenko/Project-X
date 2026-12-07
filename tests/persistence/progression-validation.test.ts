/** Untrusted saves reject before replacing an active session. */
import { describe, expect, it, vi } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';

const game = createGameModule(demo, rules);
function setup() {
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  return store;
}
describe('saved progression', () => {
  it('rejects forged progression when the module declares none', () => {
    const { progression: _progression, ...content } = demo;
    const store = createAppStore(createGameModule(content, rules));
    store.getState().startGame('surveyor');
    const snapshot = store.getState().captureSaveSnapshot();
    expect(snapshot.world.progression).toBeNull();
    const before = store.getState();
    expect(() =>
      store.getState().restoreSaveSnapshot({
        ...snapshot,
        world: { ...snapshot.world, progression: { experience: {}, tallies: {}, randomState: 0 } },
      })
    ).toThrow('declared content');
    expect(store.getState()).toBe(before);
  });
  it('round-trips changed progression and the dedicated stream', () => {
    const store = setup();
    store.getState().selectDestination({ destinationSystemId: 2 });
    const arrival = store.getState().travelToSelectedDestination()!;
    store.getState().finishTravel(arrival);
    const snapshot = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(snapshot)));
    expect(store.getState().world!.progression).toEqual(arrival.progression);
    expect(arrival.progression!.tallies.journeys).toBe(1);
  });
  it.each(['extra-skill', 'missing-skill', 'extra-tally', 'missing-tally', 'null', 'version-10'])(
    'rejects %s without publication',
    kind => {
      const store = setup();
      const snapshot = structuredClone(store.getState().captureSaveSnapshot());
      const progression = snapshot.world.progression!;
      const proposed = {
        ...snapshot,
        world: {
          ...snapshot.world,
          progression: {
            ...progression,
            experience: { ...progression.experience },
            tallies: { ...progression.tallies },
          },
        },
      };
      if (kind === 'extra-skill') proposed.world.progression.experience.forged = 1;
      if (kind === 'missing-skill') delete proposed.world.progression.experience.pathfinding;
      if (kind === 'extra-tally') proposed.world.progression.tallies.forged = 1;
      if (kind === 'missing-tally') delete proposed.world.progression.tallies.journeys;
      const input = kind === 'null' ? { ...proposed, world: { ...proposed.world, progression: null } } : proposed;
      const before = store.getState();
      const observer = vi.fn();
      const stop = store.subscribe(observer);
      expect(() =>
        store.getState().restoreSaveSnapshot(kind === 'version-10' ? { ...input, saveSchemaVersion: 10 } : input)
      ).toThrow();
      stop();
      expect(store.getState()).toBe(before);
      expect(observer).not.toHaveBeenCalled();
    }
  );
});
