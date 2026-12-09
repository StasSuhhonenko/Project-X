/** The Merchant has an unarmed hold. Local warp and map travel have separate rules. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { assessSelectedDeparture } from '@engine/features/travel/departure-readiness';
import { IDLE_PLAYER_CONTROLS } from '@engine/simulation/commands/player-controls';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import { rules } from '../rules';
import { createAuthoredEncounter } from './authored-encounter';

const gameModule = createGameModule(JSON.parse(readFileSync('modules/bm1/public/game/module.json', 'utf8')), rules);
const create = () => {
  const store = createAppStore(gameModule);
  store.getState().startGame('ferengi-merchant');
  return store;
};

/** Explicit external test fixture, not an ordinary Ferenginar spawning policy.
 * Reuse an already valid ship's components, then validate the complete imported
 * world with a known same-system target and a finite source-range trade offer. */
function withMerchant() {
  return createAuthoredEncounter(gameModule, 'ferengi-merchant', createAppStore, { stockTons: 40 }).store;
}

describe('fresh Ferengi capabilities and retained trade boundary', () => {
  it('keeps unarmed fire identical to an idle tick without inventing a weapon', () => {
    const store = withMerchant();
    const snapshot = store.getState().captureSaveSnapshot();
    const idle = createAuthoredEncounter(gameModule, 'ferengi-merchant', createAppStore, { stockTons: 40 }).store;
    idle.getState().restoreSaveSnapshot(snapshot);
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true });
    idle.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(store.getState().world).toEqual(idle.getState().world);
    expect(selectPlayerEntity(store.getState().world!).armament).toMatchObject({
      weaponDefinitionId: null,
      shotSequence: 0,
      lastAcceptedShot: null,
    });
    expect(selectPlayerEntity(store.getState().world!).condition.energy).toBe(175);
  });

  it('enforces the actual 35-ton hold on atomic purchase and imported cargo', () => {
    const store = withMerchant();
    const before = store.getState().world;
    store.getState().purchaseCargo(36);
    expect(store.getState().world).toBe(before);
    store.getState().purchaseCargo(35);
    const full = store.getState();
    expect(selectPlayerEntity(full.world!).inventory).toEqual({
      resources: { latinum: 2695, deuranium: 0, antimatter: 2 },
      cargo: [{ slot: 0, goodsId: 'medical-supplies', tons: 35 }],
    });
    expect(full.world!.entities.find(entity => entity.kind === 'npc-ship')!.tradeOffer?.stockTons).toBe(5);
    store.getState().purchaseCargo(1);
    expect(store.getState()).toBe(full);
    const snapshot = store.getState().captureSaveSnapshot();
    let publications = 0;
    const unsubscribe = store.subscribe(() => {
      publications += 1;
    });
    const excess = {
      ...snapshot,
      world: {
        ...snapshot.world,
        entities: snapshot.world.entities.map(entity =>
          entity.kind === 'player-ship'
            ? {
                ...entity,
                inventory: {
                  ...entity.inventory,
                  cargo: [
                    { slot: 0, goodsId: 'medical-supplies', tons: 20 },
                    { slot: 1, goodsId: 'equipment', tons: 16 },
                  ],
                },
              }
            : entity
        ),
      },
    };
    expect(() => store.getState().restoreSaveSnapshot(excess)).toThrow('Saved cargo exceeds vessel capacity');
    expect(store.getState()).toBe(full);
    expect(publications).toBe(0);
    unsubscribe();
    const restored = withMerchant();
    restored.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(snapshot)));
    expect(restored.getState().world).toEqual(full.world);
  });

  it('enters local warp and preserves source draw/recharge ordering without map fuel', () => {
    const store = create();
    Array.from({ length: 13 }).forEach(() =>
      store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, accelerate: true })
    );
    // Warp draws 0.5 before the source-default reserve recharge of 1.5.
    // A full shuttle therefore cycles through a qualified one-step overshoot,
    // rather than losing energy monotonically or being clamped at capacity.
    const energy = Array.from({ length: 3 }, () => {
      store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
      return selectPlayerEntity(store.getState().world!).condition.energy;
    });
    expect(energy).toEqual([176, 175.5, 175]);
    const player = selectPlayerEntity(store.getState().world!);
    expect(player.definitionId).toBe(18);
    expect(player.motion.flightMode).toBe('warp');
    expect(player.condition.energy).toBe(175);
    expect(player.inventory.resources.antimatter).toBe(2);
    expect(player.armament.weaponDefinitionId).toBeNull();
  });

  it('refuses fresh map reserves and commits the funded source route exactly once', () => {
    const store = create();
    store.getState().selectDestination({ destinationSystemId: 1 });
    const before = store.getState();
    const world = before.world!;
    const assessment = assessSelectedDeparture(world, {
      systems: gameModule.definition.systems,
      vessel: gameModule.catalog.getShipDefinition(18)!,
      rules,
      resourceIds: gameModule.definition.resources.map(resource => resource.id),
    });
    expect(assessment).toMatchObject({
      status: 'rule-refused',
      fuelBalance: 2,
      quote: { status: 'estimated', advanceDays: 21, fuelUnits: 2 },
    });
    expect(store.getState().travelToSelectedDestination()).toBeNull();
    expect(store.getState()).toBe(before);
    const snapshot = store.getState().captureSaveSnapshot();
    // Fuel-only boundary fixture; ordinary A2 travel remains unavailable.
    store.getState().restoreSaveSnapshot({
      ...snapshot,
      world: {
        ...world,
        entities: world.entities.map(entity =>
          entity.kind === 'player-ship'
            ? {
                ...entity,
                inventory: { ...entity.inventory, resources: { ...entity.inventory.resources, antimatter: 4 } },
              }
            : entity
        ),
      },
    });
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(arrival).not.toBeNull();
    expect(selectPlayerEntity(arrival)).toMatchObject({
      definitionId: 18,
      location: { systemId: 1 },
      inventory: { resources: { antimatter: 2 } },
      armament: { weaponDefinitionId: null },
    });
    expect(arrival.date).toEqual({ major: 2903, minor: 24 });
    store.getState().finishTravel(arrival);
    expect(store.getState().travelToSelectedDestination()).toBeNull();
    expect(store.getState().world).toBe(arrival);
  });
});
