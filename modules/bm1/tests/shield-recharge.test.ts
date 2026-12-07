/**
 * BM1 passive shield recharge (Symbol-2-6202.as:52-56) at the source default
 * Shields allocation of 50 (Page-1-25841.as:36-42): +0.05 points per frame,
 * strictly between empty and full.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { IDLE_PLAYER_CONTROLS } from '@engine/simulation/commands/player-controls';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import { rechargePlayerShields } from '../features/combat/shield-recharge';
import { rules } from '../rules';
import { withoutVisitTraffic } from './isolated-traffic';

// Visit traffic is omitted so no ambient fire changes the shield arithmetic.
const module = createGameModule(
  JSON.parse(readFileSync('modules/bm1/public/game/module.json', 'utf8')),
  withoutVisitTraffic(rules)
);

/** A quiet world (no encounter traffic) with the player's shields set externally. */
function createWithShields(shields: number) {
  const store = createAppStore(module);
  store.getState().startGame(module.definition.starts[0]!.id);
  const snapshot = store.getState().captureSaveSnapshot();
  store.getState().restoreSaveSnapshot({
    ...snapshot,
    world: {
      ...snapshot.world,
      entities: snapshot.world.entities.map(entity =>
        entity.kind === 'player-ship' ? { ...entity, condition: { ...entity.condition, shields } } : entity
      ),
    },
  });
  const player = selectPlayerEntity(store.getState().world!);
  const vessel = module.catalog.getShipDefinition(player.definitionId)!;
  return { store, vessel };
}

const shieldsOf = (store: ReturnType<typeof createWithShields>['store']) =>
  selectPlayerEntity(store.getState().world!).condition.shields;

describe('BM1 passive shield recharge policy', () => {
  it('adds (opsshields/10)*.01 at the source default allocation', () => {
    expect(rechargePlayerShields({ shields: 10, maximumShields: 40, repairing: false })).toBeCloseTo(10.05, 12);
    // Repair does not suppress recharge; both run in the same source frame.
    expect(rechargePlayerShields({ shields: 10, maximumShields: 40, repairing: true })).toBeCloseTo(10.05, 12);
  });

  it('keeps the legacy strict guards: empty and full banks are inert', () => {
    expect(rechargePlayerShields({ shields: 0, maximumShields: 40, repairing: false })).toBe(0);
    expect(rechargePlayerShields({ shields: 40, maximumShields: 40, repairing: false })).toBe(40);
  });

  it('clamps the final increment at the maximum instead of overshooting like Flash', () => {
    expect(rechargePlayerShields({ shields: 39.98, maximumShields: 40, repairing: false })).toBe(40);
  });
});

describe('BM1 passive shield recharge in the real world tick', () => {
  it('regenerates a partly drained bank every frame up to the vessel maximum', () => {
    const { store, vessel } = createWithShields(10);
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(shieldsOf(store)).toBeCloseTo(10.05, 10);
    Array.from({ length: 19 }).forEach(() => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
    expect(shieldsOf(store)).toBeCloseTo(11, 10);
    expect(vessel.maximumShields).toBeGreaterThan(11);
  });

  it('never revives a fully drained bank without repair', () => {
    const { store } = createWithShields(0);
    Array.from({ length: 30 }).forEach(() => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
    expect(shieldsOf(store)).toBe(0);
  });

  it('saves and restores the fractional value exactly', () => {
    const { store } = createWithShields(10);
    Array.from({ length: 3 }).forEach(() => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
    const saved = JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot()));
    const restored = createAppStore(module);
    restored.getState().restoreSaveSnapshot(saved);
    expect(selectPlayerEntity(restored.getState().world!).condition.shields).toBe(shieldsOf(store));
  });
});
