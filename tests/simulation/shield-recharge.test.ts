/**
 * Independent-module coverage for the optional passive shield-recharge
 * capability. The demo module omits the capability, so a test-local policy
 * with its own (non-BM1) rate exercises the shared orchestration.
 */
import { describe, expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules as demoRules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import type { GameRules } from '../../src/simulation/contracts/game-rules';
import type { ShieldRechargeRule } from '../../src/simulation/contracts/shield-recharge-rules';
import { resolvePlayerShieldRecharge } from '../../src/simulation/features/shield-recharge';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';

const idle = { accelerate: false, decelerate: false, turnLeft: false, turnRight: false };

/** Two points per tick, clamped by the policy itself as the contract requires. */
const twoPerTick: ShieldRechargeRule = ({ shields, maximumShields }) => Math.min(maximumShields, shields + 2);

function createStore(rules: GameRules, shields = 20, hull?: number) {
  const authored = structuredClone(demo);
  authored.starts[0]!.player.shields = shields;
  if (hull !== undefined) authored.starts[0]!.player.hull = hull;
  const gameModule = createGameModule(authored, rules);
  const store = createAppStore(gameModule);
  store.getState().startGame('surveyor');
  const vessel = gameModule.catalog.getShipDefinition(selectPlayerEntity(store.getState().world!).definitionId)!;
  return { store, vessel };
}

const shieldsOf = (store: ReturnType<typeof createStore>['store']) =>
  selectPlayerEntity(store.getState().world!).condition.shields;

describe('shared passive shield recharge', () => {
  it('leaves shields untouched when the module omits the capability', () => {
    expect(demoRules.rechargePlayerShields).toBeUndefined();
    const { store } = createStore(demoRules);
    Array.from({ length: 4 }).forEach(() => store.getState().advanceWorld(idle));
    expect(shieldsOf(store)).toBe(20);
  });

  it('applies the module increment once per tick and stops at the vessel maximum', () => {
    const { store, vessel } = createStore({ ...demoRules, rechargePlayerShields: twoPerTick });
    store.getState().advanceWorld(idle);
    expect(shieldsOf(store)).toBe(22);
    Array.from({ length: 10 }).forEach(() => store.getState().advanceWorld(idle));
    expect(shieldsOf(store)).toBe(vessel.maximumShields);
  });

  it('runs before repair in the same tick, so both increments land', () => {
    const { store } = createStore({ ...demoRules, rechargePlayerShields: twoPerTick }, 10, 70);
    store.getState().beginRepair();
    expect(selectPlayerEntity(store.getState().world!).condition.repairing).toBe(true);
    store.getState().advanceWorld(idle);
    // Demo repair adds one shield point per tick; recharge adds two first.
    expect(shieldsOf(store)).toBe(13);
  });

  it('hands the policy the tick-entry durability facts', () => {
    const seen: Parameters<ShieldRechargeRule>[0][] = [];
    const observing: ShieldRechargeRule = context => {
      seen.push(context);
      return context.shields;
    };
    const { store, vessel } = createStore({ ...demoRules, rechargePlayerShields: observing });
    const world = store.getState().world!;
    // An unchanged answer is reported as "no recharge" rather than a no-op write.
    expect(resolvePlayerShieldRecharge(world, vessel, { rechargePlayerShields: observing })).toBeUndefined();
    expect(seen.at(-1)).toEqual({ shields: 20, maximumShields: vessel.maximumShields, repairing: false });
  });

  it('rejects policy answers that would damage the player or exceed the maximum', () => {
    const { store, vessel } = createStore(demoRules);
    const world = store.getState().world!;
    expect(() => resolvePlayerShieldRecharge(world, vessel, { rechargePlayerShields: () => 19 })).toThrow(
      'cannot reduce'
    );
    expect(() =>
      resolvePlayerShieldRecharge(world, vessel, { rechargePlayerShields: () => vessel.maximumShields + 1 })
    ).toThrow('cannot exceed');
    expect(() => resolvePlayerShieldRecharge(world, vessel, { rechargePlayerShields: () => Number.NaN })).toThrow();
  });

  it('rejects a module whose optional member is not a function', () => {
    expect(() =>
      createGameModule(demo, { ...demoRules, rechargePlayerShields: 5 as unknown as ShieldRechargeRule })
    ).toThrow('do not match');
  });
});
