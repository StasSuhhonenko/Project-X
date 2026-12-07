import { createHash } from 'node:crypto';
/** C1b authenticates actual source world joins and their maintained construction. */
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

const { recover } = requireLocal('modules/bm1/tools/recover-bm1-klingon-world.cjs') ?? {};
const { readShipFrame } = requireLocal('modules/bm1/tools/recover-bm1-neutral-world.cjs') ?? {};
const { streams } = requireLocal('modules/bm1/tools/inspect-bm1.cjs') ?? {};
const baseline = readLocalJson('analysis/bm1/EXCEPTIONAL_GLYPH_BASELINE.json');
const media = readLocalJson('analysis/bm1/media/manifest.json');
const staged = JSON.parse(readFileSync('modules/bm1/public/game/module.json', 'utf8'));
const module = createGameModule(staged, rules);

describe('C1b actual Klingon world', () => {
  it.skipIf(!hasRecoveryEvidence)('reproduces exact source joins and rejects changed/truncated selector bytes', () => {
    const recovered = recover();
    expect(recovered).toEqual(JSON.parse(readFileSync('analysis/bm1/KLINGON_WORLD_RECOVERY.json', 'utf8')));
    expect(recovered.frames.map((frame: { frame: number; mediaId: number }) => [frame.frame, frame.mediaId])).toEqual([
      [39, 13],
      [79, 176],
      [80, 345],
      [81, 346],
    ]);
    const bytes: Buffer = streams.find((item: { name: string }) => item.name === 'Symbol 10').data;
    const selector = baseline.containers.find((item: { stream: string }) => item.stream === 'Symbol 10');
    const altered = Buffer.from(bytes);
    altered[6455] = altered[6455]! ^ 1;
    const expected = { mediaId: 13, matrix: [65536, 0, 0, 65536, -261, -260] };
    expect(() => readShipFrame(altered, 39, expected, selector, media)).toThrow('Changed ship selector');
    expect(() => readShipFrame(bytes.subarray(0, 6500), 39, expected, selector, media)).toThrow(
      'Changed ship selector'
    );
  });

  it('constructs actual fresh ship39, planet43 and all eight authored station records', () => {
    const store = createAppStore(module);
    store.getState().startGame('klingon-warrior');
    const world = store.getState().world!;
    expect(selectPlayerEntity(world)).toMatchObject({
      definitionId: 39,
      location: { systemId: 43, position: { x: 0, y: 0 }, rotationDegrees: 0 },
      condition: { hull: 50, shields: 40, energy: 100 },
      armament: { weaponDefinitionId: 7 },
      inventory: { resources: { deuranium: 0, antimatter: 10, latinum: 1600 } },
    });
    const system = module.definition.systems.find(system => system.id === 43)!;
    expect(system).toMatchObject({
      name: 'Hof-Maso',
      governmentId: 2,
      opposingGovernmentId: 1,
      initialStrength: 6000,
      initialPopulationBillions: 3,
      priceVariationFactor: 0,
      mapPosition: { x: 156.75, y: -92.5, status: 'verified' },
      planet: { visualTypeId: 11, surfaceTypeId: 8, displayScalePercent: 50 },
      arrival: { status: 'provisional' },
    });
    expect(system.planet.offeredEntityDefinitionIds).toEqual([34, 40, 36, 43, null, null]);
    expect(system.planet.placement.position.x).toBeCloseTo(-6.8);
    expect(system.planet.placement.position.y).toBeCloseTo(14.35);
    const stations = world.entities.filter(entity => entity.kind === 'station');
    expect(stations.map(station => station.stationId)).toEqual(
      [143, 144, 145, 146, 147, 148, 149, 151].map(id => `hof-maso-${id}`)
    );
    expect(stations.map(station => station.definitionId)).toEqual([79, 80, 81, 80, 81, 79, 79, 79]);
    expect(system.stations.map(station => station.name)).toEqual([
      'KPlex',
      'Kempek',
      'Prax',
      'Fuki',
      'Krap',
      "K'fort",
      "L'fort",
      "L'fort",
    ]);
    expect(stations.map(station => station.location.rotationDegrees)).toEqual([0, 20, 0, -15, 25, 0, 0, 0]);
    stations.forEach((station, index) => {
      expect(station.location.position.x).toBeCloseTo(
        system.planet.placement.position.x + system.stations[index]!.positionOffset.x
      );
      expect(station.location.position.y).toBeCloseTo(
        system.planet.placement.position.y + system.stations[index]!.positionOffset.y
      );
    });
    expect(stations[6]!.id).not.toBe(stations[7]!.id);
    expect(stations[6]!.location).toEqual(stations[7]!.location);
    expect(nonEncounterNpcs(world)).toHaveLength(0);
  });

  it.skipIf(!hasRecoveryEvidence)(
    'stages exact media and noncentral pivots without substituting existing vessels',
    () => {
      const evidence = recover();
      evidence.frames.forEach(
        (frame: {
          frame: number;
          nativeSize: { width: number; height: number };
          pivot: { x: number; y: number };
          sha256: string;
        }) => {
          const visual = spatial.visuals.entities.find(visual => visual.entityDefinitionId === frame.frame)!;
          expect(visual).toMatchObject({ nativeSize: frame.nativeSize, pivot: { ...frame.pivot, status: 'verified' } });
          const bytes = readFileSync(`modules/bm1/public/game/${visual.image}`);
          expect(createHash('sha256').update(bytes).digest('hex')).toBe(frame.sha256);
        }
      );
      expect(spatial.visuals.entities.find(visual => visual.entityDefinitionId === 39)).toMatchObject({
        nativeSize: { width: 25, height: 22 },
        pivot: { x: 13.05 / 25, y: 13 / 22 },
      });
      const visual = spatial.visuals.planets.find(visual => visual.visualTypeId === 11)!;
      expect(
        createHash('sha256')
          .update(readFileSync(`modules/bm1/public/game/${visual.image}`))
          .digest('hex')
      ).toBe(evidence.planetVisual.mediaSha256);
    }
  );
});
