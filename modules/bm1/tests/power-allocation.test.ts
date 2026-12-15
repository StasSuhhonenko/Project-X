/** Source arithmetic and live recharge consumers; no renderer or private evidence required. */
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import type { PowerAllocationState } from '@engine/features/power/power-state';
import { IDLE_PLAYER_CONTROLS } from '@engine/simulation/commands/player-controls';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import { selectGameHudView } from '@engine/ui/game-hud-view';
import { defaultPowerAllocation, power } from '../features/power/power-allocation';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { createHudReadModel } from '../shell/hud/hud-read-model';
import { withoutVisitTraffic } from './isolated-traffic';

const ids = ['reserves', 'engines', 'weapons', 'shields'] as const;
/** Literal source-loop oracle; bounded cases deliberately exercise sequential legacy arithmetic. */
function oracle(current: PowerAllocationState, channelId: string, percent: number) {
  const result = { ...current, [channelId]: percent };
  const peers = ids.filter(id => id !== channelId);
  const total = () => ids.reduce((sum, id) => sum + result[id]!, 0);
  while (total() > 200)
    peers.forEach(id => {
      result[id]! -= 1;
    });
  const lower = channelId === 'weapons' ? 180 : 190;
  while (channelId === 'shields' ? total() <= lower : total() < lower)
    peers.forEach(id => {
      result[id]! += 1;
    });
  return Object.fromEntries(ids.map(id => [id, Math.max(0, Math.min(100, result[id]!))]));
}

describe('BM1 source power balancing', () => {
  it.each(ids)('matches source loops for %s, including unequal peers and off-track releases', channelId => {
    const states = [
      defaultPowerAllocation,
      { reserves: 0, engines: 0, weapons: 0, shields: 0 },
      { reserves: 100, engines: 100, weapons: 100, shields: 100 },
      { reserves: 0, engines: 100, weapons: 25, shields: 65 },
      { reserves: 50, engines: 50, weapons: 40, shields: 50 },
      { reserves: 99, engines: 1, weapons: 80, shields: 0 },
    ];
    states.forEach(current => {
      Array.from({ length: 141 }, (_, index) => index - 20).forEach(percent => {
        expect(power.allocate(current, { channelId, percent })).toEqual(oracle(current, channelId, percent));
      });
    });
  });

  it('distinguishes Shields equality and Weapons lower bound', () => {
    const current = { reserves: 50, engines: 50, weapons: 40, shields: 50 };
    expect(power.allocate(current, { channelId: 'reserves', percent: 50 })).toEqual(current);
    expect(power.allocate(current, { channelId: 'shields', percent: 50 })).toEqual({
      reserves: 51,
      engines: 51,
      weapons: 41,
      shields: 50,
    });
    expect(power.allocate(defaultPowerAllocation, { channelId: 'weapons', percent: 30 })).toEqual({
      reserves: 50,
      engines: 50,
      weapons: 30,
      shields: 50,
    });
  });

  it('clamps only after balancing, without forcing a new total', () => {
    expect(power.allocate(defaultPowerAllocation, { channelId: 'reserves', percent: 1_000_000 })).toEqual({
      reserves: 100,
      engines: 0,
      weapons: 0,
      shields: 0,
    });
    expect(power.allocate(defaultPowerAllocation, { channelId: 'weapons', percent: -1_000_000 })).toEqual({
      reserves: 100,
      engines: 100,
      weapons: 0,
      shields: 100,
    });
  });
});

describe('saved power consumers', () => {
  it.each([
    { reserves: 0, engines: 100, weapons: 0, shields: 0 },
    { reserves: 100, engines: 0, weapons: 100, shields: 100 },
    { reserves: 20, engines: 100, weapons: 0, shields: 80 },
    { reserves: 20, engines: 0, weapons: 100, shields: 80 },
  ])('uses the saved recharge rates and bar covers: %j', powerAllocation => {
    const game = createGameModule(pack, withoutVisitTraffic(rules));
    const store = createAppStore(game);
    store.getState().startGame('earth-officer');
    const snapshot = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot({
      ...snapshot,
      world: {
        ...snapshot.world,
        powerAllocation,
        entities: snapshot.world.entities.map(entity =>
          entity.kind !== 'player-ship'
            ? entity
            : {
                ...entity,
                condition: { ...entity.condition, energy: 0, shields: 10 },
              }
        ),
      },
    });
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    const player = selectPlayerEntity(store.getState().world!);
    const vessel = game.catalog.getShipDefinition(player.definitionId)!;
    expect(player.condition.energy).toBeCloseTo(powerAllocation.reserves * 0.01 * vessel.fuelEfficiency, 12);
    expect(player.condition.shields).toBeCloseTo(10 + powerAllocation.shields * 0.001, 12);
    const model = createHudReadModel(
      selectGameHudView(store.getState())!,
      game.definition,
      null,
      store.getState().world!.powerAllocation!
    );
    ids.forEach(id => expect(model.masks[`ops${id}bar`]).toBe(100 - powerAllocation[id]));
    const saved = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(saved)));
    expect(store.getState().world!.powerAllocation).toEqual(powerAllocation);
  });

  it('starts fresh and restarts with all four defaults', () => {
    const game = createGameModule(pack, rules);
    const store = createAppStore(game);
    store.getState().startGame('earth-officer');
    expect(store.getState().world!.powerAllocation).toEqual(defaultPowerAllocation);
    store.getState().setPowerAllocation({ channelId: 'reserves', percent: 100 });
    expect(store.getState().world!.powerAllocation).not.toEqual(defaultPowerAllocation);
    store.getState().restartGame();
    expect(store.getState().world!.powerAllocation).toEqual(defaultPowerAllocation);
  });
});
