/** S18 replay preserves recovered BM1 cooldown and seeded encounter state. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { IDLE_PLAYER_CONTROLS } from '@engine/simulation/commands/player-controls';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import { rules } from '../rules';
import { withSeededRunabout } from './seeded-runabout';

const staged = withSeededRunabout(JSON.parse(readFileSync('modules/bm1/public/game/module.json', 'utf8')));
const gameModule = createGameModule(staged, rules);

describe('BM1 save snapshot replay', () => {
  it('resumes paid repair progress without a second debit', () => {
    const damaged = structuredClone(staged);
    damaged.starts[0].player.hull = 10;
    damaged.starts[0].player.shields = 20;
    const module = createGameModule(damaged, rules);
    const uninterrupted = createAppStore(module);
    uninterrupted.getState().startGame('earth-officer');
    uninterrupted.getState().beginRepair();
    uninterrupted.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    const saved = JSON.parse(JSON.stringify(uninterrupted.getState().captureSaveSnapshot()));
    const resumed = createAppStore(module);
    resumed.getState().restoreSaveSnapshot(saved);
    expect(selectPlayerEntity(resumed.getState().world!).condition.repairing).toBe(true);
    [uninterrupted, resumed].forEach(store => {
      Array.from({ length: 5 }).forEach(() => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
    });
    expect(resumed.getState().world).toEqual(uninterrupted.getState().world);
    expect(selectPlayerEntity(resumed.getState().world!).inventory.resources.latinum).toBe(1475);
  });

  it('continues one accepted shot, cooldown and NPC random stream identically', () => {
    const uninterrupted = createAppStore(gameModule);
    uninterrupted.getState().startGame('earth-officer');
    Array.from({ length: 8 }).forEach(() => uninterrupted.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
    const npc = uninterrupted.getState().world!.entities.find(entity => entity.kind === 'npc-ship')!;
    uninterrupted.getState().selectTarget(npc.id);
    uninterrupted.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true });
    const savedPlayer = selectPlayerEntity(uninterrupted.getState().world!);
    expect(savedPlayer.armament).toMatchObject({ shotSequence: 1, cooldownRemainingFrames: 39 });
    const serialized = JSON.parse(JSON.stringify(uninterrupted.getState().captureSaveSnapshot()));
    const resumed = createAppStore(gameModule);
    resumed.getState().restoreSaveSnapshot(serialized);
    expect(resumed.getState().world).toEqual(uninterrupted.getState().world);
    [uninterrupted, resumed].forEach(store => {
      Array.from({ length: 28 }).forEach(() => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
    });
    expect(resumed.getState().world).toEqual(uninterrupted.getState().world);
    expect(selectPlayerEntity(resumed.getState().world!).armament.cooldownRemainingFrames).toBe(11);
  });

  it('restores a completed Vulcan departure without repeating its fuel charge', () => {
    const uninterrupted = createAppStore(gameModule);
    uninterrupted.getState().startGame('vulcan-explorer');
    uninterrupted.getState().selectDestination({ destinationSystemId: 1 });
    const arrival = uninterrupted.getState().travelToSelectedDestination()!;
    uninterrupted.getState().finishTravel(arrival);
    const remainingFuel = selectPlayerEntity(arrival).inventory.resources.antimatter;
    const resumed = createAppStore(gameModule);
    resumed.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(uninterrupted.getState().captureSaveSnapshot())));
    expect(selectPlayerEntity(resumed.getState().world!).inventory.resources.antimatter).toBe(remainingFuel);
    [uninterrupted, resumed].forEach(store => {
      Array.from({ length: 12 }).forEach(() => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
    });
    expect(resumed.getState().world).toEqual(uninterrupted.getState().world);
    expect(selectPlayerEntity(resumed.getState().world!).inventory.resources.antimatter).toBe(remainingFuel);
  });
});
