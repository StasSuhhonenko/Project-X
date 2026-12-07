import { createHash } from 'node:crypto';
/** C1e authenticates actual source world joins and their maintained construction. */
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

const { recover } = requireLocal('modules/bm1/tools/recover-bm1-cardassian-world.cjs') ?? {};
const { readShipFrame } = requireLocal('modules/bm1/tools/recover-bm1-neutral-world.cjs') ?? {};
const { streams } = requireLocal('modules/bm1/tools/inspect-bm1.cjs') ?? {};
const baseline = readLocalJson('analysis/bm1/EXCEPTIONAL_GLYPH_BASELINE.json');
const media = readLocalJson('analysis/bm1/media/manifest.json');
const staged = JSON.parse(readFileSync('modules/bm1/public/game/module.json', 'utf8'));
const module = createGameModule(staged, rules);

describe('C1e actual Cardassian world', () => {
  it.skipIf(!hasRecoveryEvidence)('reproduces exact source joins and rejects changed/truncated selector bytes', () => {
    const recovered = recover();
    expect(recovered).toEqual(JSON.parse(readFileSync('analysis/bm1/CARDASSIAN_WORLD_RECOVERY.json', 'utf8')));
    expect(recovered.frames.map((frame: { frame: number; mediaId: number }) => [frame.frame, frame.mediaId])).toEqual([
      [16, 329],
      [88, 193],
      [75, 66],
      [76, 62],
      [78, 285],
    ]);
    const bytes: Buffer = streams.find((item: { name: string }) => item.name === 'Symbol 10').data;
    const selector = baseline.containers.find((item: { stream: string }) => item.stream === 'Symbol 10');
    const altered = Buffer.from(bytes);
    const selectedOffset = recovered.frames[0].offset;
    altered[selectedOffset] = altered[selectedOffset]! ^ 1;
    const expected = { mediaId: 329, matrix: [39334, 0, 0, 39334, -322, -266] };
    expect(() => readShipFrame(altered, 16, expected, selector, media)).toThrow('Changed ship selector');
    expect(() => readShipFrame(bytes.subarray(0, 1000), 16, expected, selector, media)).toThrow(
      'Changed ship selector'
    );
    expect(() =>
      readShipFrame(bytes, 16, { mediaId: 329, matrix: [65536, 0, 0, 65536, -322, -266] }, selector, media)
    ).toThrow();
  });

  it('constructs actual fresh ship16, planet50 and all seven authored station records', () => {
    const store = createAppStore(module);
    store.getState().startGame('cardassian-minion');
    const world = store.getState().world!;
    expect(selectPlayerEntity(world)).toMatchObject({
      definitionId: 16,
      location: { systemId: 50, position: { x: 0, y: 0 }, rotationDegrees: 0 },
      condition: { hull: 50, shields: 50, energy: 200 },
      armament: { weaponDefinitionId: 3 },
      inventory: { resources: { deuranium: 0, antimatter: 10, latinum: 2100 } },
    });
    const system = module.definition.systems.find(system => system.id === 50)!;
    expect(system).toMatchObject({
      name: 'Cardassia',
      governmentId: 3,
      opposingGovernmentId: 4,
      initialStrength: 6000,
      initialPopulationBillions: 9,
      priceVariationFactor: 3,
      mapPosition: { x: -173.25, y: -54.25, status: 'verified' },
      planet: { visualTypeId: 8, surfaceTypeId: 5, displayScalePercent: 50 },
      arrival: { status: 'provisional' },
    });
    expect(system.planet.offeredEntityDefinitionIds).toEqual([31, 32, 16, null, null, null]);
    expect(system.planet.placement.position.x).toBeCloseTo(-6.8);
    expect(system.planet.placement.position.y).toBeCloseTo(14.35);
    const stations = world.entities.filter(entity => entity.kind === 'station');
    expect(stations.map(station => station.stationId)).toEqual(
      [156, 157, 158, 159, 160, 161, 162].map(id => `cardassia-${id}`)
    );
    expect(stations.map(station => station.definitionId)).toEqual([88, 88, 75, 76, 88, 78, 78]);
    expect(system.stations.map(station => station.name)).toEqual([
      'Clak Nor',
      'Duek Nor',
      'Pex Outpost',
      'Dukat Pub',
      'Turok Nor',
      'C329',
      'C382',
    ]);
    expect(system.stations.map(station => station.positionOffset)).toEqual([
      { x: -199, y: -205 },
      { x: 117, y: 215 },
      { x: 471, y: -78 },
      { x: 387, y: -290 },
      { x: -1597, y: 989 },
      { x: -1935, y: 689 },
      { x: 933, y: -2556 },
    ]);
    expect(stations.map(station => station.location.rotationDegrees)).toEqual([0, 0, 0, 0, 0, 20, 0]);
    stations.forEach((station, index) => {
      expect(station.location.position.x).toBeCloseTo(
        system.planet.placement.position.x + system.stations[index]!.positionOffset.x
      );
      expect(station.location.position.y).toBeCloseTo(
        system.planet.placement.position.y + system.stations[index]!.positionOffset.y
      );
    });
    expect(new Set(stations.map(station => station.id)).size).toBe(7);
    expect(nonEncounterNpcs(world)).toHaveLength(0);
    expect(module.catalog.getShipDefinition(16)).toMatchObject({
      cargoCapacity: 40,
      maximumSpeedPerFrame: 25,
      turnDegreesPerFrame: 10,
      startingWeaponIds: [3, null, null],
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
      expect(spatial.visuals.entities.find(visual => visual.entityDefinitionId === 16)).toMatchObject({
        nativeSize: { width: 52, height: 61 },
        scale: 39334 / 65536,
        pivot: { x: 16.1 / (39334 / 65536) / 52, y: 13.3 / (39334 / 65536) / 61 },
      });
      const player = evidence.frames[0];
      // Anchor normalization must reconstruct translation after bitmap scaling.
      expect(-player.nativeSize.width * player.scale * player.pivot.x).toBeCloseTo(-16.1, 12);
      expect(-player.nativeSize.height * player.scale * player.pivot.y).toBeCloseTo(-13.3, 12);
      const visual = spatial.visuals.planets.find(visual => visual.visualTypeId === 8)!;
      expect(
        createHash('sha256')
          .update(readFileSync(`modules/bm1/public/game/${visual.image}`))
          .digest('hex')
      ).toBe(evidence.planetVisual.mediaSha256);
    }
  );
});
