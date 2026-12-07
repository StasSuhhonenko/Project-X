import { createHash } from 'node:crypto';
/** C1f consumes actual Galor source data without duplicating the Cardassia world. */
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
const { recover } = requireLocal('modules/bm1/tools/recover-bm1-gul-world.cjs') ?? {};
const { readShipFrame } = requireLocal('modules/bm1/tools/recover-bm1-neutral-world.cjs') ?? {};
const { streams } = requireLocal('modules/bm1/tools/inspect-bm1.cjs') ?? {};
const module = createGameModule(JSON.parse(readFileSync('modules/bm1/public/game/module.json', 'utf8')), rules);
const create = () => {
  const store = createAppStore(module);
  store.getState().startGame('cardassian-gul');
  return store;
};

describe('C1f fresh Gul world and content boundary', () => {
  it.skipIf(!hasRecoveryEvidence)(
    'reproduces authenticated frame31 and rejects corrupt selector enclosure or matrix',
    () => {
      const evidence = recover();
      expect(evidence).toEqual(JSON.parse(readFileSync('analysis/bm1/GUL_WORLD_RECOVERY.json', 'utf8')));
      const bytes: Buffer = streams.find((item: { name: string }) => item.name === 'Symbol 10').data;
      const selector = require('../../../analysis/bm1/EXCEPTIONAL_GLYPH_BASELINE.json').containers.find(
        (item: { stream: string }) => item.stream === 'Symbol 10'
      );
      const media = require('../../../analysis/bm1/media/manifest.json');
      const expected = { mediaId: 20, matrix: [65536, 0, 0, 65536, -721, -1030] };
      const changed = Buffer.from(bytes);
      changed[evidence.frame.offset] = changed[evidence.frame.offset]! ^ 1;
      expect(() => readShipFrame(changed, 31, expected, selector, media)).toThrow();
      expect(() => readShipFrame(bytes.subarray(0, evidence.frame.offset), 31, expected, selector, media)).toThrow();
      expect(() => readShipFrame(bytes, 31, { ...expected, mediaId: 329 }, selector, media)).toThrow();
    }
  );

  it('preserves source fresh shields100, defaults3/19/empty and reused world identities', () => {
    const store = create();
    const world = store.getState().world!;
    expect(selectPlayerEntity(world)).toMatchObject({
      definitionId: 31,
      condition: { hull: 450, shields: 100, energy: 3000 },
      armament: { weaponDefinitionId: 3 },
      inventory: { resources: { deuranium: 500, antimatter: 15, latinum: 10000 } },
    });
    expect(module.catalog.getShipDefinition(31)).toMatchObject({
      sizeClass: 4,
      fuelEfficiency: 5,
      cargoCapacity: 600,
      maximumHull: 450,
      maximumShields: 500,
      maximumSpeedPerFrame: 65,
      turnDegreesPerFrame: 7,
      startingWeaponIds: [3, 19, null],
    });
    expect(world.entities.filter(entity => entity.kind === 'station').map(entity => entity.stationId)).toEqual(
      [156, 157, 158, 159, 160, 161, 162].map(id => `cardassia-${id}`)
    );
    expect(nonEncounterNpcs(world).length > 0).toBe(false);
    expect(module.definition.systems.filter(system => system.id === 50)).toHaveLength(1);
    store.getState().startGame('cardassian-minion');
    expect(selectPlayerEntity(store.getState().world!)).toMatchObject({
      definitionId: 16,
      condition: { hull: 50, shields: 50, energy: 200 },
      inventory: { resources: { deuranium: 0, antimatter: 10, latinum: 2100 } },
    });
  });

  it.skipIf(!hasRecoveryEvidence)(
    'stages unchanged Media20 pixels and spatial registration independently of preview',
    () => {
      const frame = recover().frame;
      const visual = spatial.visuals.entities.find(visual => visual.entityDefinitionId === 31)!;
      expect(visual).toMatchObject({
        nativeSize: { width: 69, height: 135 },
        pivot: { x: 36.05 / 69, y: 51.5 / 135, status: 'verified' },
      });
      expect(visual.scale ?? 1).toBe(1);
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
    // Reserve recharge is applied after the0.5 drain and can overshoot3000.
    // Fresh reserve50% * efficiency5 supplies2.5, with no device21 multiplier.
    expect(selectPlayerEntity(store.getState().world!).condition.energy).toBe(3001.5);
    expect(selectPlayerEntity(store.getState().world!).inventory.resources.antimatter).toBe(15);
    store.getState().selectDestination({ destinationSystemId: 12 });
    expect(
      assessSelectedDeparture(store.getState().world!, {
        systems: module.definition.systems,
        vessel: module.catalog.getShipDefinition(31)!,
        rules,
        resourceIds: module.definition.resources.map(resource => resource.id),
      })
    ).toMatchObject({ status: 'ready', fuelBalance: 15, quote: { advanceDays: 39, fuelUnits: 2 } });
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(selectPlayerEntity(arrival).inventory.resources.antimatter).toBe(13);
    store.getState().finishTravel(arrival);
    expect(store.getState().travelToSelectedDestination()).toBeNull();
    expect(store.getState().world).toBe(arrival);
  });

  it('fires only actual primary3 in a labeled external encounter with size4 damage and cooldown', () => {
    const { store, targetId } = createAuthoredEncounter(module, 'cardassian-gul', createAppStore, {
      condition: { hull: 20, shields: 20 },
    });
    Array.from({ length: 10 }).forEach(() => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true });
    const fired = selectPlayerEntity(store.getState().world!);
    expect(fired.condition.energy).toBe(2995);
    expect(fired.armament).toMatchObject({
      weaponDefinitionId: 3,
      cooldownRemainingFrames: 19,
      shotSequence: 1,
      resolvedShotSequence: 1,
      lastAcceptedShot: { weaponDefinitionId: 3, targetEntityId: targetId },
    });
    // Polaron3 damage3 * actual size4 =12; torpedo19 remains unconsumed.
    expect(nonEncounterNpcs(store.getState().world!)[0]!.condition).toEqual({
      hull: 20,
      shields: 8,
    });
    expect(module.catalog.getShipDefinition(31)!.startingWeaponIds).toEqual([3, 19, null]);
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true });
    const held = selectPlayerEntity(store.getState().world!);
    expect(held.armament).toMatchObject({
      weaponDefinitionId: 3,
      shotSequence: 1,
      resolvedShotSequence: 1,
      cooldownRemainingFrames: 18,
    });
    expect(held.condition.energy).toBe(2997.5); // Reserve recharge only, no second debit.
    expect(nonEncounterNpcs(store.getState().world!)[0]!.condition).toEqual({
      hull: 20,
      shields: 8,
    });
    expect(held.inventory.resources).toEqual(fired.inventory.resources);
  });

  it('refuses repair at fresh full hull despite shields100 without payment or publication', () => {
    const store = create();
    const before = store.getState();
    const player = selectPlayerEntity(before.world!);
    expect(player.condition).toMatchObject({ hull: 450, shields: 100, repairing: false });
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

  it('rejects incompatible packs and aggregate600-ton overflow before publishing', () => {
    const store = create();
    const before = store.getState();
    const snapshot = before.captureSaveSnapshot();
    let publications = 0;
    const unsubscribe = store.subscribe(() => {
      publications += 1;
    });
    expect(() =>
      store.getState().restoreSaveSnapshot({ ...snapshot, module: { ...snapshot.module, version: '0.10.0' } })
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
                      { slot: 0, goodsId: 'supplies', tons: 300 },
                      { slot: 1, goodsId: 'instruments', tons: 301 },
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
