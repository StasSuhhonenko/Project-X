import { createHash } from 'node:crypto';
/** Source composition, original bytes and exact registration for systems with station aliases. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createGameModule } from '@engine/content/game-module';
import { PixiSpatialConfigurationSchema } from '@engine/rendering/pixi/configuration';
import { requireLocal } from '../../../tests/fixtures/local-evidence';
import spatialData from '../public/game/spatial.json';
import { rules } from '../rules';
import { hasRecoveryEvidence } from './recovery-evidence';

const spatial = PixiSpatialConfigurationSchema.parse(spatialData);

const { recover } = requireLocal('modules/bm1/tools/recover-bm1-c2-alias-composition.cjs') ?? {};
const raw = JSON.parse(readFileSync('modules/bm1/public/game/module.json', 'utf8'));
const module = createGameModule(raw, rules);
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

describe('Source content for systems with aliased stations', () => {
  it.skipIf(!hasRecoveryEvidence)(
    'keeps all original ordinary rows in source order and distinct stable placements',
    () => {
      const evidence = recover();
      expect(module.definition.systems).toHaveLength(48);
      expect(module.definition.systems.flatMap(system => system.stations)).toHaveLength(159);
      [4, 38, 45].forEach(id => {
        const system = module.definition.systems.find(system => system.id === id)!;
        const rows = evidence.stations.filter((row: { fields: string[] }) => Number(row.fields[0]) === id);
        expect(system.stations.map(station => station.name)).toEqual(
          rows.map((row: { fields: string[] }) => row.fields[13])
        );
        expect(system.stations.map(station => station.structureDefinitionId)).toEqual(
          rows.map((row: { fields: string[] }) => Number(row.fields[1]))
        );
        expect(new Set(system.stations.map(station => station.id)).size).toBe(rows.length);
        expect(system.mapPosition).toEqual({
          ...evidence.maps.find((map: { id: number }) => map.id === id).position,
          status: 'verified',
        });
        expect(system.planet.placement).toEqual(
          module.definition.systems.find(system => system.id === 1)!.planet.placement
        );
      });
      const hosIchu = module.definition.systems.find(system => system.id === 45)!;
      expect(hosIchu.planet).toMatchObject({ visualTypeId: 6, hasNebula: false, hasAsteroids: true });
      expect(hosIchu.planet.offeredEntityDefinitionIds).toEqual([null, null, null, null, null, null]);
      const lfort = module.definition.systems
        .find(system => system.id === 43)!
        .stations.filter(station => station.name === "L'fort");
      expect(lfort).toHaveLength(2);
      expect(lfort[0]!.id).not.toBe(lfort[1]!.id);
      expect(lfort[0]!.positionOffset).toEqual(lfort[1]!.positionOffset);
    }
  );

  it.skipIf(!hasRecoveryEvidence)('publishes original planet/ship bytes with source scale exactly once', () => {
    const evidence = recover();
    evidence.planets.forEach(
      (frame: {
        frameNumber: number;
        mediaFile: string;
        mediaSha256: string;
        nativeSize: unknown;
        pivot: { x: number; y: number };
      }) => {
        const visual = spatial.visuals.planets.find(visual => visual.visualTypeId === frame.frameNumber)!;
        expect(visual.nativeSize).toEqual(frame.nativeSize);
        expect(visual.pivot).toEqual({ ...frame.pivot, status: 'verified' });
        expect(hash(readFileSync(`modules/bm1/public/game/${visual.image}`))).toBe(frame.mediaSha256);
      }
    );
    evidence.frames.forEach(
      (frame: {
        frame: number;
        sha256: string;
        nativeSize: unknown;
        pivot: { x: number; y: number };
        scale: number;
      }) => {
        const visual = spatial.visuals.entities.find(visual => visual.entityDefinitionId === frame.frame)!;
        expect(visual.nativeSize).toEqual(frame.nativeSize);
        expect(visual.pivot).toEqual({ ...frame.pivot, status: 'verified' });
        expect(visual.scale).toBe(frame.scale);
        expect(hash(readFileSync(`modules/bm1/public/game/${visual.image}`))).toBe(frame.sha256);
      }
    );
    const battlecruiser = spatial.visuals.entities.find(visual => visual.entityDefinitionId === 41)!;
    expect(battlecruiser.scale).toBe(43691 / 65536);
  });
});
