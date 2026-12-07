import { createHash } from 'node:crypto';
/** C1c authenticates actual source world joins and their maintained construction. */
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

const { recover } = requireLocal('modules/bm1/tools/recover-bm1-ferengi-world.cjs') ?? {};
const { readShipFrame } = requireLocal('modules/bm1/tools/recover-bm1-neutral-world.cjs') ?? {};
const { streams } = requireLocal('modules/bm1/tools/inspect-bm1.cjs') ?? {};
const baseline = readLocalJson('analysis/bm1/EXCEPTIONAL_GLYPH_BASELINE.json');
const media = readLocalJson('analysis/bm1/media/manifest.json');
const staged = JSON.parse(readFileSync('modules/bm1/public/game/module.json', 'utf8'));
const module = createGameModule(staged, rules);

describe('C1c actual Ferengi world', () => {
  it.skipIf(!hasRecoveryEvidence)('reproduces exact source joins and rejects changed/truncated selector bytes', () => {
    const recovered = recover();
    expect(recovered).toEqual(JSON.parse(readFileSync('analysis/bm1/FERENGI_WORLD_RECOVERY.json', 'utf8')));
    expect(recovered.frames.map((frame: { frame: number; mediaId: number }) => [frame.frame, frame.mediaId])).toEqual([
      [18, 18],
      [75, 66],
      [76, 62],
      [83, 191],
    ]);
    const bytes: Buffer = streams.find((item: { name: string }) => item.name === 'Symbol 10').data;
    const selector = baseline.containers.find((item: { stream: string }) => item.stream === 'Symbol 10');
    const altered = Buffer.from(bytes);
    const selectedOffset = recovered.frames[0].offset;
    altered[selectedOffset] = altered[selectedOffset]! ^ 1;
    const expected = { mediaId: 18, matrix: [65536, 0, 0, 65536, -131, -180] };
    expect(() => readShipFrame(altered, 18, expected, selector, media)).toThrow('Changed ship selector');
    expect(() => readShipFrame(bytes.subarray(0, 1000), 18, expected, selector, media)).toThrow(
      'Changed ship selector'
    );
  });

  it('constructs actual fresh ship18, planet14 and all six authored station records', () => {
    const store = createAppStore(module);
    store.getState().startGame('ferengi-merchant');
    const world = store.getState().world!;
    expect(selectPlayerEntity(world)).toMatchObject({
      definitionId: 18,
      location: { systemId: 14, position: { x: 0, y: 0 }, rotationDegrees: 0 },
      condition: { hull: 25, shields: 50, energy: 175 },
      armament: { weaponDefinitionId: null },
      inventory: { resources: { deuranium: 0, antimatter: 2, latinum: 2800 } },
    });
    const system = module.definition.systems.find(system => system.id === 14)!;
    expect(system).toMatchObject({
      name: 'Ferenginar',
      governmentId: 7,
      opposingGovernmentId: null,
      initialStrength: 7000,
      initialPopulationBillions: 8,
      priceVariationFactor: 8,
      mapPosition: { x: -61.15, y: 182.6, status: 'verified' },
      planet: { visualTypeId: 8, surfaceTypeId: 7, displayScalePercent: 80 },
      arrival: { status: 'provisional' },
    });
    expect(system.planet.offeredEntityDefinitionIds).toEqual([18, 19, 17, 24, 26, 14]);
    expect(system.planet.placement.position.x).toBeCloseTo(-6.8);
    expect(system.planet.placement.position.y).toBeCloseTo(14.35);
    const stations = world.entities.filter(entity => entity.kind === 'station');
    expect(stations.map(station => station.stationId)).toEqual([64, 65, 66, 67, 68, 69].map(id => `ferenginar-${id}`));
    expect(stations.map(station => station.definitionId)).toEqual([76, 76, 75, 75, 76, 83]);
    expect(system.stations.map(station => station.name)).toEqual([
      'Sharp Tooth',
      'The Big Ear',
      'Contracts End',
      'Greed Central',
      'Snuff This',
      "Zek's Used Ships",
    ]);
    expect(system.stations.map(station => station.positionOffset)).toEqual([
      { x: 217, y: -351 },
      { x: -315, y: -399 },
      { x: -240, y: -261 },
      { x: -544, y: 311 },
      { x: 151, y: 600 },
      { x: 863, y: 184 },
    ]);
    expect(stations.map(station => station.location.rotationDegrees)).toEqual([0, -35, 0, 0, 25, -35]);
    stations.forEach((station, index) => {
      expect(station.location.position.x).toBeCloseTo(
        system.planet.placement.position.x + system.stations[index]!.positionOffset.x
      );
      expect(station.location.position.y).toBeCloseTo(
        system.planet.placement.position.y + system.stations[index]!.positionOffset.y
      );
    });
    expect(new Set(stations.map(station => station.id)).size).toBe(6);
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
      expect(spatial.visuals.entities.find(visual => visual.entityDefinitionId === 18)).toMatchObject({
        nativeSize: { width: 14, height: 20 },
        pivot: { x: 6.55 / 14, y: 9 / 20 },
      });
      const visual = spatial.visuals.planets.find(visual => visual.visualTypeId === 8)!;
      expect(
        createHash('sha256')
          .update(readFileSync(`modules/bm1/public/game/${visual.image}`))
          .digest('hex')
      ).toBe(evidence.planetVisual.mediaSha256);
    }
  );
});
