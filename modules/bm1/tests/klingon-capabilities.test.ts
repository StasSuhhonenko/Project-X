/** C1b keeps local flight, map travel and deferred projectile combat distinct. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { assessSelectedDeparture } from '@engine/features/travel/departure-readiness';
import { IDLE_PLAYER_CONTROLS } from '@engine/simulation/commands/player-controls';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import { rules } from '../rules';

const gameModule = createGameModule(JSON.parse(readFileSync('modules/bm1/public/game/module.json', 'utf8')), rules);
const create = () => {
  const store = createAppStore(gameModule);
  store.getState().startGame('klingon-warrior');
  return store;
};

describe('fresh Klingon capabilities and retained limits', () => {
  it('refuses the actual fresh reserve, then allows funded map travel for the same impulse vessel', () => {
    const store = create();
    store.getState().selectDestination({ destinationSystemId: 6 });
    const before = store.getState();
    const world = before.world!;
    const assessment = assessSelectedDeparture(world, {
      systems: gameModule.definition.systems,
      vessel: gameModule.catalog.getShipDefinition(39)!,
      rules,
      resourceIds: gameModule.definition.resources.map(resource => resource.id),
    });
    expect(assessment).toMatchObject({
      status: 'rule-refused',
      fuelBalance: 10,
      quote: { status: 'estimated', advanceDays: 74, fuelUnits: 8 },
    });
    let publications = 0;
    const unsubscribe = store.subscribe(() => {
      publications += 1;
    });
    expect(store.getState().travelToSelectedDestination()).toBeNull();
    expect(store.getState()).toBe(before);
    expect(publications).toBe(0);
    unsubscribe();

    // An explicit external fuel-only fixture isolates map eligibility from the
    // ship's local-flight capability. No ship, speed or equipment is replaced.
    const snapshot = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot({
      ...snapshot,
      world: {
        ...world,
        entities: world.entities.map(entity =>
          entity.kind === 'player-ship'
            ? {
                ...entity,
                inventory: { ...entity.inventory, resources: { ...entity.inventory.resources, antimatter: 20 } },
              }
            : entity
        ),
      },
    });
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(arrival).not.toBeNull();
    expect(selectPlayerEntity(arrival)).toMatchObject({
      definitionId: 39,
      location: { systemId: 6 },
      inventory: { resources: { antimatter: 12 } },
    });
    expect(arrival.date).toEqual({ major: 2903, minor: 77 });
    expect(store.getState().activeStartId).toBe('klingon-warrior');
    store.getState().finishTravel(arrival);
    expect(store.getState().travelToSelectedDestination()).toBeNull();
    expect(store.getState().world).toBe(arrival);
  });

  // Authored maximum 25: the source tests the maximum before each two-unit
  // step, so held acceleration overshoots past -25/zoom and takes the warp
  // boost, exactly as the original B'rel does. Expected settle speeds follow
  // the source arithmetic: zoom1 -24 -> -26 -> -31; zoom2 settles at -25.5;
  // zoom4 reaches -25.5 but the source absolute clamp -100/zoom holds it at -25.
  it.each([
    [1, -31],
    [2, -25.5],
    [4, -25],
  ])('overshoots into source local warp at zoom %s', (zoom, settled) => {
    const store = create();
    const snapshot = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot({ ...snapshot, world: { ...snapshot.world, cameraZoom: zoom } });
    Array.from({ length: 40 }).forEach(() =>
      store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, accelerate: true })
    );
    const motion = selectPlayerEntity(store.getState().world!).motion;
    expect(motion.speedPerFrame).toBeCloseTo(settled, 9);
    expect(motion.flightMode).toBe('warp');
  });

  it('keeps deferred cannon firing identical to an idle tick without spending or damaging', () => {
    const store = create();
    // Hof-Maso now has authenticated lifecycle actors. Use a real mutable
    // source station rather than transplanting an unauthored Earth encounter.
    const station = store
      .getState()
      .world!.entities.find(
        entity => entity.kind === 'station' && entity.combat?.recordId === 'bm1-station-record-149'
      )!;
    store.getState().selectTarget(station.id);
    const fixture = store.getState().captureSaveSnapshot();
    const idle = createAppStore(gameModule);
    idle.getState().restoreSaveSnapshot(fixture);
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true });
    idle.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(store.getState().world).toEqual(idle.getState().world);
    expect(selectPlayerEntity(store.getState().world!).armament).toMatchObject({
      weaponDefinitionId: 7,
      shotSequence: 0,
    });
    expect(selectPlayerEntity(store.getState().world!).condition.energy).toBe(100);
  });
});
