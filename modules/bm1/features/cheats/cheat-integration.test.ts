/** Real BM1 resolver through the app's transaction and content-aware save owner. */
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import pack from '../../public/game/module.json';
import { rules } from '../../rules';

describe('BM1 cheat command persistence', () => {
  it('publishes all seven ilovetocheat writes once and retains them through save/reload without draws or new keys', () => {
    const game = createGameModule(pack, rules);
    const store = createAppStore(game);
    store.getState().startGame('earth-officer');
    const before = store.getState().world!;
    const player = selectPlayerEntity(before);
    expect(store.getState().submitTextCommand({ text: 'ilovetocheat' })).toBe(true);
    const after = store.getState().world!;
    expect(Object.keys(after)).toEqual(Object.keys(before));
    expect(selectPlayerEntity(after).inventory.resources).toEqual({
      ...player.inventory.resources,
      latinum: 999999,
      deuranium: 999999,
    });
    expect(after.progression!.experience).toMatchObject({
      navigation: 1000,
      'away-team': 1000,
      engineering: 1000,
      tactical: 1000,
    });
    expect(after.progression!.randomState).toBe(before.progression!.randomState);
    expect(after.randomState).toBe(before.randomState);
    expect(after.lifecycle!.systemStanding.find(row => row.systemId === player.location.systemId)?.value).toBe(100);
    const saved = JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot()));
    expect(store.getState().submitTextCommand({ text: 'imbad' })).toBe(true);
    store.getState().restoreSaveSnapshot(saved);
    expect(store.getState().world).toEqual(after);
  });
  it('stores 110 unclamped and absolute skills can lower values above1000', () => {
    const store = createAppStore(createGameModule(pack, rules));
    store.getState().startGame('earth-officer');
    store.getState().submitTextCommand({ text: 'everyonelovesme' });
    const standings = store.getState().world!.lifecycle!.systemStanding;
    expect(standings.filter(row => row.systemId <= 50).every(row => row.value === 110)).toBe(true);
    const saved = structuredClone(store.getState().captureSaveSnapshot()!);
    store.getState().restoreSaveSnapshot({
      ...saved,
      world: {
        ...saved.world,
        progression: {
          ...saved.world.progression!,
          experience: { ...saved.world.progression!.experience, navigation: 2000 },
        },
      },
    });
    store.getState().submitTextCommand({ text: 'allknowing' });
    expect(store.getState().world!.progression!.experience.navigation).toBe(1000);
  });
});
