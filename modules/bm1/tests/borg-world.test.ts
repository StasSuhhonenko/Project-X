import { createHash } from 'node:crypto';
/** C1h consumes actual Cube/Vex data; external encounter and damage are explicit. */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { assessSelectedDeparture } from '@engine/features/travel/departure-readiness';
import { PixiSpatialConfigurationSchema } from '@engine/rendering/pixi/configuration';
import { IDLE_PLAYER_CONTROLS } from '@engine/simulation/commands/player-controls';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import { requireLocal } from '../../../tests/fixtures/local-evidence';
import { getTravelRestriction, NEBULA_NAVIGATION_REQUIREMENT } from '../features/travel/travel-restrictions';
import spatialData from '../public/game/spatial.json';
import { rules } from '../rules';
import { createAuthoredEncounter } from './authored-encounter';
import { nonEncounterNpcs, withoutEncounterShips } from './population';
import { hasRecoveryEvidence } from './recovery-evidence';

const spatial = PixiSpatialConfigurationSchema.parse(spatialData);

const require = createRequire(import.meta.url);
const { recover } = requireLocal('modules/bm1/tools/recover-bm1-borg-world.cjs') ?? {};
const { readShipFrame } = requireLocal('modules/bm1/tools/recover-bm1-neutral-world.cjs') ?? {};
const { streams } = requireLocal('modules/bm1/tools/inspect-bm1.cjs') ?? {};
const module = createGameModule(JSON.parse(readFileSync('modules/bm1/public/game/module.json', 'utf8')), rules);
const create = () => {
  const store = createAppStore(module);
  store.getState().startGame('borg');
  return store;
};

describe('C1h actual fresh Cube and Vex boundaries', () => {
  it.skipIf(!hasRecoveryEvidence)(
    'reproduces source evidence and rejects damaged/truncated/wrong selector records',
    () => {
      const evidence = recover();
      expect(evidence).toEqual(JSON.parse(readFileSync('analysis/bm1/BORG_WORLD_RECOVERY.json', 'utf8')));
      const bytes: Buffer = streams.find((item: { name: string }) => item.name === 'Symbol 10').data;
      const selector = require('../../../analysis/bm1/EXCEPTIONAL_GLYPH_BASELINE.json').containers.find(
        (item: { stream: string }) => item.stream === 'Symbol 10'
      );
      const media = require('../../../analysis/bm1/media/manifest.json');
      const expected = { mediaId: 128, matrix: [84510, 0, 0, 84510, -5229, -4899] };
      const changed = Buffer.from(bytes);
      changed[evidence.frame.offset] = changed[evidence.frame.offset]! ^ 1;
      expect(() => readShipFrame(changed, 44, expected, selector, media)).toThrow();
      expect(() => readShipFrame(bytes.subarray(0, evidence.frame.offset), 44, expected, selector, media)).toThrow();
      expect(() => readShipFrame(bytes, 44, { ...expected, mediaId: 22 }, selector, media)).toThrow();
    }
  );

  it('preserves source defaults, large resources, actual Vex flags and empty station/offer collections', () => {
    const world = create().getState().world!;
    expect(selectPlayerEntity(world)).toMatchObject({
      definitionId: 44,
      condition: { hull: 5000, shields: 100, energy: 5000 },
      armament: { weaponDefinitionId: 5, cooldownRemainingFrames: 3 },
      inventory: { cargo: [], resources: { deuranium: 999999, antimatter: 50, latinum: 999999 } },
    });
    expect(module.catalog.getShipDefinition(44)).toMatchObject({
      sizeClass: 6,
      fuelEfficiency: 20,
      cargoCapacity: 1000,
      maximumHull: 5000,
      maximumShields: 5000,
      maximumSpeedPerFrame: 5,
      turnDegreesPerFrame: 1,
      startingWeaponIds: [5, 17, null],
    });
    expect(
      withoutEncounterShips(world).filter(entity => entity.kind === 'station' || entity.kind === 'npc-ship')
    ).toEqual([]);
    expect(module.definition.systems.find(system => system.id === 34)).toMatchObject({
      name: 'Vex',
      governmentId: 14,
      opposingGovernmentId: 6,
      initialStrength: 50000,
      initialPopulationBillions: 1,
      priceVariationFactor: 0,
      stations: [],
      mapPosition: { x: 214.85, y: 255.85, status: 'verified' },
      planet: {
        visualTypeId: 12,
        surfaceTypeId: 9,
        displayScalePercent: 100,
        hasNebula: true,
        hasAsteroids: false,
        offeredEntityDefinitionIds: [null, null, null, null, null, null],
      },
    });
  });

  it.skipIf(!hasRecoveryEvidence)(
    'stages original pixels with separate bitmap and player-parent scales and reuses planet12',
    () => {
      const frame = recover().frame;
      const visual = spatial.visuals.entities.find(visual => visual.entityDefinitionId === 44)!;
      expect(visual).toMatchObject({
        nativeSize: { width: 403, height: 396 },
        scale: 84510 / 65536,
        playerScale: 0.5,
        pivot: { x: 5229 / 20 / (84510 / 65536) / 403, y: 4899 / 20 / (84510 / 65536) / 396, status: 'verified' },
      });
      expect(
        createHash('sha256')
          .update(readFileSync(`modules/bm1/public/game/${visual.image}`))
          .digest('hex')
      ).toBe(frame.sha256);
      expect(spatial.visuals.planets.filter(visual => visual.visualTypeId === 12)).toHaveLength(1);
    }
  );

  it('uses actual impulse-only local propulsion while separately paying a real map departure', () => {
    const store = create();
    Array.from({ length: 20 }).forEach(() =>
      store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, accelerate: true })
    );
    expect(selectPlayerEntity(store.getState().world!)).toMatchObject({
      motion: { flightMode: 'impulse' },
      condition: { energy: 5000 },
      inventory: { resources: { antimatter: 50 } },
    });
    expect(selectPlayerEntity(store.getState().world!).motion.speedPerFrame).toBe(-6);
    store.getState().selectDestination({ destinationSystemId: 6 });
    expect(
      assessSelectedDeparture(store.getState().world!, {
        systems: module.definition.systems,
        vessel: module.catalog.getShipDefinition(44)!,
        rules,
        resourceIds: module.definition.resources.map(resource => resource.id),
      })
    ).toMatchObject({ status: 'ready', fuelBalance: 50, quote: { advanceDays: 60, fuelUnits: 1 } });
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(selectPlayerEntity(arrival).inventory.resources.antimatter).toBe(49);
    store.getState().finishTravel(arrival);
    expect(store.getState().travelToSelectedDestination()).toBeNull();
    expect(store.getState().world).toBe(arrival);
  });

  it('honors source size6 zero cooldown with two distinct paid hits on successive held ticks', () => {
    const { store } = createAuthoredEncounter(module, 'borg', createAppStore, {
      condition: { hull: 50, shields: 50 },
      // Pin two player hits; ambient beams now also damage the merchant.
      visitTraffic: false,
    });
    Array.from({ length: 3 }).forEach(() => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true });
    expect(selectPlayerEntity(store.getState().world!)).toMatchObject({
      condition: { energy: 4980 },
      armament: { weaponDefinitionId: 5, cooldownRemainingFrames: 0, shotSequence: 1, resolvedShotSequence: 1 },
    });
    expect(nonEncounterNpcs(store.getState().world!)[0]!.condition).toEqual({
      hull: 50,
      shields: 20,
    });
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true });
    expect(selectPlayerEntity(store.getState().world!)).toMatchObject({
      condition: { energy: 4970 },
      armament: { weaponDefinitionId: 5, cooldownRemainingFrames: 0, shotSequence: 2, resolvedShotSequence: 2 },
    });
    expect(nonEncounterNpcs(store.getState().world!)[0]!.condition).toEqual({
      hull: 40,
      shields: 0,
    });
  });

  it('refuses source nebula re-entry after departure and imported return selection without publication', () => {
    expect([32, 33, 34].map(getTravelRestriction)).toEqual(Array(3).fill(NEBULA_NAVIGATION_REQUIREMENT));
    expect(getTravelRestriction(6)).toBeNull();
    expect(NEBULA_NAVIGATION_REQUIREMENT.minimumExperience).toBe(100);
    const store = create();
    store.getState().selectDestination({ destinationSystemId: 6 });
    store.getState().finishTravel(store.getState().travelToSelectedDestination()!);
    store.getState().selectDestination({ destinationSystemId: 34 });
    // This import only retains an ordinary paid journey and selection; it cannot
    // introduce an invented experience field or unlock source nebula access.
    const restored = createAppStore(module);
    restored.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot())));
    [store, restored].forEach(candidate => {
      const before = candidate.getState();
      expect(
        assessSelectedDeparture(before.world!, {
          systems: module.definition.systems,
          vessel: module.catalog.getShipDefinition(44)!,
          rules,
          resourceIds: module.definition.resources.map(resource => resource.id),
        })
      ).toMatchObject({ status: 'rule-refused', fuelBalance: 49, quote: { advanceDays: 60, fuelUnits: 1 } });
      let publications = 0;
      const unsubscribe = candidate.subscribe(() => {
        publications += 1;
      });
      expect(candidate.getState().travelToSelectedDestination()).toBeNull();
      expect(candidate.getState()).toBe(before);
      expect(publications).toBe(0);
      expect(candidate.getState().captureSaveSnapshot()).toEqual(before.captureSaveSnapshot());
      unsubscribe();
    });
  });

  it('refuses fresh full-hull repair without publication and charges damaged-fixture service once', () => {
    const store = create();
    const before = store.getState();
    store.getState().beginRepair();
    expect(store.getState()).toBe(before);
    // External validated damage, not an ordinary Vex encounter.
    const snapshot = before.captureSaveSnapshot();
    store.getState().restoreSaveSnapshot({
      ...snapshot,
      world: {
        ...snapshot.world,
        entities: snapshot.world.entities.map(entity =>
          entity.kind === 'player-ship' ? { ...entity, condition: { ...entity.condition, hull: 4990 } } : entity
        ),
      },
    });
    store.getState().beginRepair();
    expect(selectPlayerEntity(store.getState().world!)).toMatchObject({
      condition: { repairing: true },
      inventory: { resources: { latinum: 997494 } },
    });
    const paid = store.getState();
    store.getState().beginRepair();
    expect(store.getState()).toBe(paid);
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    // Passive recharge (+0.05, Symbol2:52-56) settles before repair (+5) in the same frame.
    expect(selectPlayerEntity(store.getState().world!).condition).toMatchObject({ hull: 4995 });
    expect(selectPlayerEntity(store.getState().world!).condition.shields).toBeCloseTo(105.05, 10);
  });

  it('rejects prior packs, invalid equipment, nonfinite energy and safe aggregate cargo overflow atomically', () => {
    const store = create();
    const before = store.getState();
    const snapshot = before.captureSaveSnapshot();
    let publications = 0;
    const unsubscribe = store.subscribe(() => {
      publications += 1;
    });
    expect(() =>
      store.getState().restoreSaveSnapshot({ ...snapshot, module: { ...snapshot.module, version: '0.12.0' } })
    ).toThrow('incompatible game module or version');
    expect(() =>
      store.getState().restoreSaveSnapshot({ ...snapshot, module: { ...snapshot.module, rulesApiVersion: 9 } })
    ).toThrow();
    [
      (entity: ReturnType<typeof selectPlayerEntity>) => ({
        ...entity,
        armament: { ...entity.armament, weaponDefinitionId: 9999 },
      }),
      (entity: ReturnType<typeof selectPlayerEntity>) => ({
        ...entity,
        condition: { ...entity.condition, energy: Infinity },
      }),
      (entity: ReturnType<typeof selectPlayerEntity>) => ({
        ...entity,
        inventory: {
          ...entity.inventory,
          cargo: [
            { slot: 0, goodsId: 'supplies', tons: 500 },
            { slot: 1, goodsId: 'instruments', tons: 501 },
          ],
        },
      }),
    ].forEach(change =>
      expect(() =>
        store.getState().restoreSaveSnapshot({
          ...snapshot,
          world: {
            ...snapshot.world,
            entities: snapshot.world.entities.map(entity => (entity.kind === 'player-ship' ? change(entity) : entity)),
          },
        })
      ).toThrow()
    );
    expect(store.getState()).toBe(before);
    expect(publications).toBe(0);
    unsubscribe();
  });
});
