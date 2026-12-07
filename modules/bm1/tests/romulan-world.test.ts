import { createHash } from 'node:crypto';
/** C1d authenticates actual source world joins and their maintained construction. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { PixiSpatialConfigurationSchema } from '@engine/rendering/pixi/configuration';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import { readLocalJson, requireLocal } from '../../../tests/fixtures/local-evidence';
import spatialData from '../public/game/spatial.json';
import { rules } from '../rules';
import { nonEncounterNpcs } from './population';
import { hasRecoveryEvidence } from './recovery-evidence';

const spatial = PixiSpatialConfigurationSchema.parse(spatialData);

const { recover } = requireLocal('modules/bm1/tools/recover-bm1-romulan-world.cjs') ?? {};
const { readShipFrame } = requireLocal('modules/bm1/tools/recover-bm1-neutral-world.cjs') ?? {};
const { streams } = requireLocal('modules/bm1/tools/inspect-bm1.cjs') ?? {};
const baseline = readLocalJson('analysis/bm1/EXCEPTIONAL_GLYPH_BASELINE.json');
const media = readLocalJson('analysis/bm1/media/manifest.json');
const staged = JSON.parse(readFileSync('modules/bm1/public/game/module.json', 'utf8'));
const module = createGameModule(staged, rules);

describe('C1d actual Romulan world', () => {
  it.skipIf(!hasRecoveryEvidence)('reproduces exact source joins and rejects changed/truncated selector bytes', () => {
    const recovered = recover();
    expect(recovered).toEqual(JSON.parse(readFileSync('analysis/bm1/ROMULAN_WORLD_RECOVERY.json', 'utf8')));
    expect(recovered.frames.map((frame: { frame: number; mediaId: number }) => [frame.frame, frame.mediaId])).toEqual([
      [29, 33],
      [90, 347],
      [86, 177],
      [83, 191],
      [78, 285],
      [75, 66],
      [76, 62],
      [87, 190],
      [84, 192],
    ]);
    const bytes: Buffer = streams.find((item: { name: string }) => item.name === 'Symbol 10').data;
    const selector = baseline.containers.find((item: { stream: string }) => item.stream === 'Symbol 10');
    const altered = Buffer.from(bytes);
    const selectedOffset = recovered.frames[0].offset;
    altered[selectedOffset] = altered[selectedOffset]! ^ 1;
    const expected = { mediaId: 33, matrix: [55827, 0, 0, 55827, -191, -225] };
    expect(() => readShipFrame(altered, 29, expected, selector, media)).toThrow('Changed ship selector');
    expect(() => readShipFrame(bytes.subarray(0, 1000), 29, expected, selector, media)).toThrow(
      'Changed ship selector'
    );
    expect(() =>
      readShipFrame(bytes, 29, { mediaId: 33, matrix: [65536, 0, 0, 65536, -191, -225] }, selector, media)
    ).toThrow();
  });

  it('constructs actual fresh ship29, planet31 and all eight authored station records', () => {
    const store = createAppStore(module);
    store.getState().startGame('romulan-soldier');
    const world = store.getState().world!;
    expect(selectPlayerEntity(world)).toMatchObject({
      definitionId: 29,
      location: { systemId: 31, position: { x: 0, y: 0 }, rotationDegrees: 0 },
      condition: { hull: 25, shields: 50, energy: 125 },
      armament: { weaponDefinitionId: 7 },
      inventory: { resources: { deuranium: 0, antimatter: 2, latinum: 1800 } },
    });
    const system = module.definition.systems.find(system => system.id === 31)!;
    expect(system).toMatchObject({
      name: 'Romulus',
      governmentId: 6,
      opposingGovernmentId: 13,
      initialStrength: 9000,
      initialPopulationBillions: 9,
      priceVariationFactor: 3,
      mapPosition: { x: -94.15, y: 236.85, status: 'verified' },
      planet: { visualTypeId: 10, surfaceTypeId: 6, displayScalePercent: 100 },
      arrival: { status: 'provisional' },
    });
    expect(system.planet.offeredEntityDefinitionIds).toEqual([29, 28, 27, null, null, null]);
    expect(system.planet.placement.position.x).toBeCloseTo(-6.8);
    expect(system.planet.placement.position.y).toBeCloseTo(14.35);
    const stations = world.entities.filter(entity => entity.kind === 'station');
    expect(stations.map(station => station.stationId)).toEqual(
      [99, 100, 101, 102, 103, 104, 105, 106].map(id => `romulus-${id}`)
    );
    expect(stations.map(station => station.definitionId)).toEqual([90, 86, 83, 78, 75, 76, 87, 84]);
    expect(system.stations.map(station => station.name)).toEqual([
      'Praetor Center',
      'G1',
      'Waryard',
      'GX1 (abandoned)',
      'Rinsu',
      'Tuansu',
      'G32',
      'Kpec Prison',
    ]);
    expect(system.stations.map(station => station.positionOffset)).toEqual([
      { x: 78, y: 151 },
      { x: -88, y: 189 },
      { x: -252, y: -213 },
      { x: 1871, y: -3731 },
      { x: 355, y: -1331 },
      { x: -591, y: -1295 },
      { x: 323, y: -1150 },
      { x: -2869, y: 3211 },
    ]);
    expect(stations.map(station => station.location.rotationDegrees)).toEqual([0, 5, 0, 0, 0, 0, 0, 0]);
    stations.forEach((station, index) => {
      expect(station.location.position.x).toBeCloseTo(
        system.planet.placement.position.x + system.stations[index]!.positionOffset.x
      );
      expect(station.location.position.y).toBeCloseTo(
        system.planet.placement.position.y + system.stations[index]!.positionOffset.y
      );
    });
    expect(new Set(stations.map(station => station.id)).size).toBe(8);
    expect(nonEncounterNpcs(world)).toHaveLength(0);
    expect(module.catalog.getShipDefinition(29)).toMatchObject({
      cargoCapacity: 25,
      maximumSpeedPerFrame: 35,
      turnDegreesPerFrame: 15,
      startingWeaponIds: [7, null, null],
    });
  });

  it.skipIf(!hasRecoveryEvidence)(
    'stages exact media and noncentral pivots without substituting existing vessels',
    () => {
      const evidence = recover();
      evidence.frames.forEach(
        (frame: {
          frame: number;
          scale: number;
          nativeSize: { width: number; height: number };
          pivot: { x: number; y: number };
          sha256: string;
        }) => {
          const visual = spatial.visuals.entities.find(visual => visual.entityDefinitionId === frame.frame)!;
          expect(visual).toMatchObject({ nativeSize: frame.nativeSize, pivot: { ...frame.pivot, status: 'verified' } });
          expect(visual.scale ?? 1).toBe(frame.scale);
          const bytes = readFileSync(`modules/bm1/public/game/${visual.image}`);
          expect(createHash('sha256').update(bytes).digest('hex')).toBe(frame.sha256);
        }
      );
      expect(spatial.visuals.entities.find(visual => visual.entityDefinitionId === 29)).toMatchObject({
        nativeSize: { width: 22, height: 27 },
        scale: 55827 / 65536,
        pivot: { x: 9.55 / (55827 / 65536) / 22, y: 11.25 / (55827 / 65536) / 27 },
      });
      const player = evidence.frames[0];
      // Anchor normalization must reconstruct translation after bitmap scaling.
      expect(-player.nativeSize.width * player.scale * player.pivot.x).toBeCloseTo(-9.55, 12);
      expect(-player.nativeSize.height * player.scale * player.pivot.y).toBeCloseTo(-11.25, 12);
      const visual = spatial.visuals.planets.find(visual => visual.visualTypeId === 10)!;
      expect(
        createHash('sha256')
          .update(readFileSync(`modules/bm1/public/game/${visual.image}`))
          .digest('hex')
      ).toBe(evidence.planetVisual.mediaSha256);
    }
  );
});
