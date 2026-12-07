/** Actual Hideki equipment, hold and flight/map boundaries; fixtures are explicit. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { assessSelectedDeparture } from '@engine/features/travel/departure-readiness';
import { IDLE_PLAYER_CONTROLS } from '@engine/simulation/commands/player-controls';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import { rules } from '../rules';
import { createAuthoredEncounter } from './authored-encounter';
import { nonEncounterNpcs } from './population';

const gameModule = createGameModule(JSON.parse(readFileSync('modules/bm1/public/game/module.json', 'utf8')), rules);
const create = () => {
  const store = createAppStore(gameModule);
  store.getState().startGame('cardassian-minion');
  return store;
};

/** An external validated encounter, not an ordinary Cardassia spawning policy.
 * Borrow a supported NPC shape and assign separate source-range trade stock;
 * no weapon, energy, movement capability or source start resource is changed. */
function withTarget() {
  return createAuthoredEncounter(gameModule, 'cardassian-minion', createAppStore, {
    stockTons: 50,
    condition: { hull: 20, shields: 20 },
  });
}

describe('fresh Cardassian capabilities and explicit encounter fixtures', () => {
  it('fires its actual Polaron primary using existing cost, cooldown and hit rules', () => {
    const ordinary = create();
    expect(nonEncounterNpcs(ordinary.getState().world!).length > 0).toBe(false);
    const { store, targetId } = withTarget();
    expect(selectPlayerEntity(store.getState().world!).armament).toMatchObject({
      weaponDefinitionId: 3,
      cooldownRemainingFrames: 10,
      shotSequence: 0,
    });
    Array.from({ length: 10 }).forEach(() => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true });
    const world = store.getState().world!;
    const player = selectPlayerEntity(world);
    expect(player.condition.energy).toBe(195);
    expect(player.armament).toMatchObject({
      weaponDefinitionId: 3,
      cooldownRemainingFrames: 49,
      shotSequence: 1,
      resolvedShotSequence: 1,
      lastAcceptedShot: { weaponDefinitionId: 3, targetEntityId: targetId },
    });
    expect(nonEncounterNpcs(world)[0]!.condition).toEqual({ hull: 20, shields: 17 });
    // Held fire on the next frame cannot spend again or resolve the old hit twice.
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true });
    expect(selectPlayerEntity(store.getState().world!).armament.shotSequence).toBe(1);
    expect(nonEncounterNpcs(store.getState().world!)[0]!.condition).toEqual({
      hull: 20,
      shields: 17,
    });
  });

  it('commits exactly40 tons and rejects purchase/import overflow without publication', () => {
    const { store } = withTarget();
    const before = store.getState();
    store.getState().purchaseCargo(41);
    expect(store.getState()).toBe(before);
    store.getState().purchaseCargo(40);
    const full = store.getState();
    expect(selectPlayerEntity(full.world!).inventory).toEqual({
      resources: { latinum: 1980, deuranium: 0, antimatter: 10 },
      cargo: [{ slot: 0, goodsId: 'medical-supplies', tons: 40 }],
    });
    expect(nonEncounterNpcs(full.world!)[0]!.tradeOffer?.stockTons).toBe(10);
    store.getState().purchaseCargo(1);
    expect(store.getState()).toBe(full);
    const saved = store.getState().captureSaveSnapshot();
    let publications = 0;
    const unsubscribe = store.subscribe(() => {
      publications += 1;
    });
    expect(() =>
      store.getState().restoreSaveSnapshot({
        ...saved,
        world: {
          ...saved.world,
          entities: saved.world.entities.map(entity =>
            entity.kind === 'player-ship'
              ? {
                  ...entity,
                  inventory: {
                    ...entity.inventory,
                    cargo: [
                      { slot: 0, goodsId: 'instruments', tons: 20 },
                      { slot: 1, goodsId: 'supplies', tons: 21 },
                    ],
                  },
                }
              : entity
          ),
        },
      })
    ).toThrow('Saved cargo exceeds vessel capacity');
    expect(store.getState()).toBe(full);
    expect(publications).toBe(0);
    unsubscribe();
    const { store: restored } = withTarget();
    restored.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(saved)));
    expect(restored.getState().world).toEqual(full.world);
  });

  it('overshoots authored25 into source local warp, with half-rate turning', () => {
    const store = create();
    Array.from({ length: 20 }).forEach(() =>
      store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, accelerate: true })
    );
    // The source tests the maximum before its two-unit step: -24 -> -26 crosses
    // native warp -25 and takes the -5 boost to -31 (Symbol-2-6202.as:58-62).
    expect(selectPlayerEntity(store.getState().world!).motion).toMatchObject({
      speedPerFrame: -31,
      flightMode: 'warp',
    });
    [1, 2, 4].forEach(zoom => {
      const before = selectPlayerEntity(store.getState().world!);
      store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, turnRight: true });
      const player = selectPlayerEntity(store.getState().world!);
      expect(store.getState().world!.cameraZoom).toBe(zoom);
      expect(player.motion.flightMode).toBe('warp');
      expect(player.location.rotationDegrees - before.location.rotationDegrees).toBe(5);
      store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, zoomOut: true });
    });
    // Local warp is not map travel: no antimatter is consumed.
    expect(selectPlayerEntity(store.getState().world!).inventory.resources.antimatter).toBe(10);
  });

  it('funds ordinary map travel while local flight stays impulse, then refuses the return reserve', () => {
    const store = create();
    store.getState().selectDestination({ destinationSystemId: 12 });
    const environment = {
      systems: gameModule.definition.systems,
      vessel: gameModule.catalog.getShipDefinition(16)!,
      rules,
      resourceIds: gameModule.definition.resources.map(resource => resource.id),
    };
    expect(assessSelectedDeparture(store.getState().world!, environment)).toMatchObject({
      status: 'ready',
      fuelBalance: 10,
      quote: { status: 'estimated', advanceDays: 39, fuelUnits: 4 },
    });
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(arrival).not.toBeNull();
    expect(selectPlayerEntity(arrival)).toMatchObject({
      definitionId: 16,
      location: { systemId: 12 },
      motion: { flightMode: 'impulse' },
      inventory: { resources: { antimatter: 6, latinum: 2100, deuranium: 0 } },
      armament: { weaponDefinitionId: 3 },
    });
    expect(arrival.date).toEqual({ major: 2903, minor: 42 });
    store.getState().finishTravel(arrival);
    expect(store.getState().travelToSelectedDestination()).toBeNull();
    expect(store.getState().world).toBe(arrival);
    store.getState().selectDestination({ destinationSystemId: 50 });
    const before = store.getState();
    // The actual remaining six units cover the four-unit debit, but39 days
    // fail the independent strict reserve39<36. Refusal publishes nothing.
    expect(assessSelectedDeparture(before.world!, environment)).toMatchObject({
      status: 'rule-refused',
      fuelBalance: 6,
      quote: { status: 'estimated', advanceDays: 39, fuelUnits: 4 },
    });
    let publications = 0;
    const unsubscribe = store.subscribe(() => {
      publications += 1;
    });
    expect(store.getState().travelToSelectedDestination()).toBeNull();
    expect(store.getState()).toBe(before);
    expect(publications).toBe(0);
    unsubscribe();
  });
});
