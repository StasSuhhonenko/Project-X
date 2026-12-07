import { createHash } from 'node:crypto';
/** C1g consumes actual Fighter source data with stationless Blender. */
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
import spatialData from '../public/game/spatial.json';
import { rules } from '../rules';
import { createAuthoredEncounter } from './authored-encounter';
import { nonEncounterNpcs } from './population';
import { hasRecoveryEvidence } from './recovery-evidence';

const spatial = PixiSpatialConfigurationSchema.parse(spatialData);

const require = createRequire(import.meta.url);
const { recover } = requireLocal('modules/bm1/tools/recover-bm1-dominion-world.cjs') ?? {};
const { readShipFrame } = requireLocal('modules/bm1/tools/recover-bm1-neutral-world.cjs') ?? {};
const { streams } = requireLocal('modules/bm1/tools/inspect-bm1.cjs') ?? {};
const module = createGameModule(JSON.parse(readFileSync('modules/bm1/public/game/module.json', 'utf8')), rules);
const create = () => {
  const store = createAppStore(module);
  store.getState().startGame('dominion-soldier');
  return store;
};

describe('C1g fresh Dominion world and content boundary', () => {
  it.skipIf(!hasRecoveryEvidence)(
    'reproduces authenticated frame30 and rejects corrupt selector enclosure or matrix',
    () => {
      const evidence = recover();
      expect(evidence).toEqual(JSON.parse(readFileSync('analysis/bm1/DOMINION_WORLD_RECOVERY.json', 'utf8')));
      const bytes: Buffer = streams.find((item: { name: string }) => item.name === 'Symbol 10').data;
      const selector = require('../../../analysis/bm1/EXCEPTIONAL_GLYPH_BASELINE.json').containers.find(
        (item: { stream: string }) => item.stream === 'Symbol 10'
      );
      const media = require('../../../analysis/bm1/media/manifest.json');
      const expected = { mediaId: 22, matrix: [47015, 0, 0, 47015, -431, -320] };
      const changed = Buffer.from(bytes);
      changed[evidence.frame.offset] = changed[evidence.frame.offset]! ^ 1;
      expect(() => readShipFrame(changed, 30, expected, selector, media)).toThrow();
      expect(() => readShipFrame(bytes.subarray(0, evidence.frame.offset), 30, expected, selector, media)).toThrow();
      expect(() => readShipFrame(bytes, 30, { ...expected, mediaId: 329 }, selector, media)).toThrow();
    }
  );

  it('preserves source fresh shields100, defaults2/16/empty and stationless Blender', () => {
    const store = create();
    const world = store.getState().world!;
    expect(selectPlayerEntity(world)).toMatchObject({
      definitionId: 30,
      condition: { hull: 150, shields: 100, energy: 150 },
      armament: { weaponDefinitionId: 2 },
      inventory: { resources: { deuranium: 500, antimatter: 15, latinum: 10000 } },
    });
    expect(module.catalog.getShipDefinition(30)).toMatchObject({
      sizeClass: 3,
      fuelEfficiency: 3,
      cargoCapacity: 30,
      maximumHull: 150,
      maximumShields: 200,
      maximumSpeedPerFrame: 50,
      turnDegreesPerFrame: 15,
      startingWeaponIds: [2, 16, null],
    });
    expect(world.entities.filter(entity => entity.kind === 'station').map(entity => entity.stationId)).toEqual([]);
    expect(nonEncounterNpcs(world).length > 0).toBe(false);
    expect(module.definition.systems.filter(system => system.id === 29)).toHaveLength(1);
    store.getState().startGame('cardassian-minion');
    expect(selectPlayerEntity(store.getState().world!)).toMatchObject({
      definitionId: 16,
      condition: { hull: 50, shields: 50, energy: 200 },
      inventory: { resources: { deuranium: 0, antimatter: 10, latinum: 2100 } },
    });
  });

  it.skipIf(!hasRecoveryEvidence)(
    'stages unchanged Media22 pixels and spatial registration independently of preview',
    () => {
      const frame = recover().frame;
      const visual = spatial.visuals.entities.find(visual => visual.entityDefinitionId === 30)!;
      expect(visual).toMatchObject({
        nativeSize: { width: 56, height: 46 },
        pivot: { x: 431 / 20 / (47015 / 65536) / 56, y: 320 / 20 / (47015 / 65536) / 46, status: 'verified' },
      });
      expect(visual.scale ?? 1).toBe(47015 / 65536);
      expect(
        createHash('sha256')
          .update(readFileSync(`modules/bm1/public/game/${visual.image}`))
          .digest('hex')
      ).toBe(frame.sha256);
    }
  );

  it('uses real warp capability and independently charges real map fuel once', () => {
    const store = create();
    Array.from({ length: 20 }).forEach(() =>
      store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, accelerate: true })
    );
    expect(selectPlayerEntity(store.getState().world!).motion.flightMode).toBe('warp');
    // Reserve recharge is applied after the0.5 drain and can overshoot150.
    // Fresh reserve50% * efficiency3 supplies1.5, with no device21 multiplier.
    expect(selectPlayerEntity(store.getState().world!).condition.energy).toBe(151);
    expect(selectPlayerEntity(store.getState().world!).inventory.resources.antimatter).toBe(15);
    store.getState().selectDestination({ destinationSystemId: 12 });
    expect(
      assessSelectedDeparture(store.getState().world!, {
        systems: module.definition.systems,
        vessel: module.catalog.getShipDefinition(30)!,
        rules,
        resourceIds: module.definition.resources.map(resource => resource.id),
      })
    ).toMatchObject({ status: 'ready', fuelBalance: 15, quote: { advanceDays: 35, fuelUnits: 3 } });
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(selectPlayerEntity(arrival).inventory.resources.antimatter).toBe(12);
    store.getState().finishTravel(arrival);
    expect(store.getState().travelToSelectedDestination()).toBeNull();
    expect(store.getState().world).toBe(arrival);
    store.getState().selectDestination({ destinationSystemId: 29 });
    const returned = store.getState().travelToSelectedDestination()!;
    expect(selectPlayerEntity(returned).inventory.resources.antimatter).toBe(9);
    store.getState().finishTravel(returned);
  });

  it('refuses the actual unaffordable Hof-Maso route without payment or publication', () => {
    const store = create();
    store.getState().selectDestination({ destinationSystemId: 43 });
    expect(
      assessSelectedDeparture(store.getState().world!, {
        systems: module.definition.systems,
        vessel: module.catalog.getShipDefinition(30)!,
        rules,
        resourceIds: module.definition.resources.map(resource => resource.id),
      })
    ).toMatchObject({ status: 'insufficient-fuel', fuelBalance: 15, quote: { advanceDays: 146, fuelUnits: 16 } });
    const before = store.getState();
    let publications = 0;
    const unsubscribe = store.subscribe(() => {
      publications += 1;
    });
    expect(store.getState().travelToSelectedDestination()).toBeNull();
    expect(store.getState()).toBe(before);
    expect(publications).toBe(0);
    unsubscribe();
  });

  it('fires only actual primary2 in a labeled external encounter with size3 damage and cooldown', () => {
    const { store, targetId } = createAuthoredEncounter(module, 'dominion-soldier', createAppStore, {
      condition: { hull: 20, shields: 20 },
    });
    Array.from({ length: 13 }).forEach(() => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true });
    const fired = selectPlayerEntity(store.getState().world!);
    expect(fired.condition.energy).toBe(145);
    expect(fired.armament).toMatchObject({
      weaponDefinitionId: 2,
      cooldownRemainingFrames: 38,
      shotSequence: 1,
      resolvedShotSequence: 1,
      lastAcceptedShot: { weaponDefinitionId: 2, targetEntityId: targetId },
    });
    // Particle Beam2 damage8 * actual size3 =24; torpedo16 remains unconsumed.
    expect(nonEncounterNpcs(store.getState().world!)[0]!.condition).toEqual({
      hull: 16,
      shields: 0,
    });
    expect(module.catalog.getShipDefinition(30)!.startingWeaponIds).toEqual([2, 16, null]);
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true });
    const held = selectPlayerEntity(store.getState().world!);
    expect(held.armament).toMatchObject({
      weaponDefinitionId: 2,
      shotSequence: 1,
      resolvedShotSequence: 1,
      cooldownRemainingFrames: 37,
    });
    expect(held.condition.energy).toBe(146.5); // Reserve recharge only, no second debit.
    expect(nonEncounterNpcs(store.getState().world!)[0]!.condition).toEqual({
      hull: 16,
      shields: 0,
    });
    expect(held.inventory.resources).toEqual(fired.inventory.resources);
  });

  it('refuses repair at fresh full hull despite shields100 without payment or publication', () => {
    const store = create();
    const before = store.getState();
    const player = selectPlayerEntity(before.world!);
    expect(player.condition).toMatchObject({ hull: 150, shields: 100, repairing: false });
    let publications = 0;
    const unsubscribe = store.subscribe(() => {
      publications += 1;
    });
    store.getState().beginRepair();
    expect(store.getState()).toBe(before);
    expect(selectPlayerEntity(store.getState().world!)).toBe(player);
    expect(player.inventory.resources.latinum).toBe(10000);
    expect(publications).toBe(0);
    unsubscribe();
  });

  it('rejects incompatible packs and aggregate30-ton overflow before publishing', () => {
    const store = create();
    const before = store.getState();
    const snapshot = before.captureSaveSnapshot();
    let publications = 0;
    const unsubscribe = store.subscribe(() => {
      publications += 1;
    });
    expect(() =>
      store.getState().restoreSaveSnapshot({ ...snapshot, module: { ...snapshot.module, version: '0.11.0' } })
    ).toThrow('incompatible game module or version');
    expect(() =>
      store.getState().restoreSaveSnapshot({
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
                      { slot: 0, goodsId: 'supplies', tons: 15 },
                      { slot: 1, goodsId: 'instruments', tons: 16 },
                    ],
                  },
                }
              : entity
          ),
        },
      })
    ).toThrow('Saved cargo exceeds vessel capacity');
    expect(store.getState()).toBe(before);
    expect(publications).toBe(0);
    unsubscribe();
  });
});
