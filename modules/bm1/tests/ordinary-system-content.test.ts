import { createHash } from 'node:crypto';
/** Ordinary composition is compared with authenticated source, independently
 * from its explicit lifecycle activation and public-command behavior tests. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createGameModule } from '@engine/content/game-module';
import { PixiSpatialConfigurationSchema } from '@engine/rendering/pixi/configuration';
import { entityVisualSize } from '@engine/rendering/pixi/entity-visual-size';
import { requireLocal } from '../../../tests/fixtures/local-evidence';
import spatialData from '../public/game/spatial.json';
import { rules } from '../rules';
import { hasRecoveryEvidence } from './recovery-evidence';

const spatial = PixiSpatialConfigurationSchema.parse(spatialData);

const { recover, worldFrameGeometry } = requireLocal('modules/bm1/tools/recover-bm1-ordinary-world.cjs') ?? {};
const evidence = hasRecoveryEvidence ? recover() : undefined;
const module = createGameModule(JSON.parse(readFileSync('modules/bm1/public/game/module.json', 'utf8')), rules);
const excluded = [10, 17, 24, 26, 32, 33, 47, 51, 52];
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

describe('Ordinary system content and source records', () => {
  it.skipIf(!hasRecoveryEvidence)(
    'accounts for every source system and keeps special cases explicitly excluded',
    () => {
      expect(evidence.audit).toHaveLength(52);
      expect(evidence.maps).toHaveLength(50);
      expect(
        evidence.audit
          .filter((system: { status: string }) => system.status === 'excluded')
          .map((system: { id: number }) => system.id)
      ).toEqual(excluded);
      expect(
        module.definition.systems
          .filter(system => ![33, 47, 51, 52].includes(system.id))
          .filter(system => system.governmentId !== null)
          .map(system => system.id)
          .sort((a, b) => a - b)
      ).toEqual(Array.from({ length: 52 }, (_, index) => index + 1).filter(id => !excluded.includes(id)));
      expect(
        module.definition.systems
          .filter(system => ![33, 47, 51, 52].includes(system.id))
          .flatMap(system => system.stations)
      ).toHaveLength(159);
      expect(evidence.audit.find((system: { id: number }) => system.id === 26)).toMatchObject({
        name: 'Konae',
        mapName: 'Konael',
        status: 'excluded',
      });
      expect(evidence.audit.find((system: { id: number }) => system.id === 51)).toMatchObject({
        mapName: 'Dyson',
        marker: null,
        status: 'excluded',
      });
      expect(evidence.audit.find((system: { id: number }) => system.id === 52)).toMatchObject({
        mapName: null,
        marker: null,
        status: 'excluded',
      });
      expect(evidence.selectedStations.map((row: { legacyRecordNumber: number }) => row.legacyRecordNumber)).toEqual([
        ...Array.from({ length: 149 }, (_, index) => index + 3),
        ...Array.from({ length: 10 }, (_, index) => index + 155),
      ]);
    }
  );

  it.skipIf(!hasRecoveryEvidence)(
    'preserves complete station order, source geometry and every original map marker',
    () => {
      module.definition.systems
        .filter(system => ![33, 47, 51, 52].includes(system.id))
        .forEach(system => {
          const rows = evidence.selectedStations.filter(
            (row: { fields: string[] }) => Number(row.fields[0]) === system.id
          );
          expect(system.stations.map(station => station.name)).toEqual(
            rows.map((row: { fields: string[] }) => row.fields[13])
          );
          expect(system.stations.map(station => station.structureDefinitionId)).toEqual(
            rows.map((row: { fields: string[] }) => Number(row.fields[1]))
          );
          expect(system.stations.map(station => station.positionOffset)).toEqual(
            rows.map((row: { fields: string[] }) => ({ x: Number(row.fields[3]), y: Number(row.fields[4]) }))
          );
          expect(system.stations.map(station => station.rotationDegrees)).toEqual(
            rows.map((row: { fields: string[] }) => Number(row.fields[6]))
          );
          expect(new Set(system.stations.map(station => station.id)).size).toBe(rows.length);
          expect(system.mapPosition).toEqual({
            ...evidence.maps.find((map: { id: number }) => map.id === system.id).position,
            status: 'verified',
          });
        });
      expect(module.definition.governments).toEqual(
        expect.arrayContaining([
          { id: 8, name: 'Andorian' },
          { id: 9, name: 'Delpin' },
          { id: 10, name: 'Lysian' },
          { id: 11, name: 'Tholian Syndicate' },
        ])
      );
      const abandoned = module.definition.lifecycle!.stationRecords.filter(row => row.initialStrength === 10);
      expect(abandoned.map(row => Number(row.id.slice(-3))).sort((a, b) => a - b)).toEqual([
        37, 38, 39, 70, 84, 102, 163,
      ]);
      expect(abandoned.every(row => row.maximumStrength > row.initialStrength)).toBe(true);
    }
  );

  it.skipIf(!hasRecoveryEvidence)(
    'stages all required original bitmap bytes and exact scale/pivot registrations',
    () => {
      // 34 ordinary-world frames, the seven conquest reward hulls (60-66) and
      // the catalogue hulls 23, 48 and 49.
      expect(evidence.frames).toHaveLength(44);
      evidence.frames.forEach(
        (frame: {
          frame: number;
          sha256: string;
          nativeSize: { width: number; height: number };
          pivot: { x: number; y: number };
          scale?: number;
          axisScale?: { x: number; y: number };
          rawMatrix: number[];
        }) => {
          const visual = spatial.visuals.entities.find(visual => visual.entityDefinitionId === frame.frame)!;
          expect(visual.nativeSize).toEqual(frame.nativeSize);
          expect(visual.pivot).toEqual({ ...frame.pivot, status: 'verified' });
          expect(visual.scale).toBe(frame.scale);
          expect(visual.axisScale).toEqual(frame.axisScale);
          expect(hash(readFileSync(`modules/bm1/public/game/${visual.image}`))).toBe(frame.sha256);
          const size = entityVisualSize(visual);
          expect(size.width).toBeCloseTo((frame.nativeSize.width * frame.rawMatrix[0]!) / 65536, 10);
          expect(size.height).toBeCloseTo((frame.nativeSize.height * frame.rawMatrix[3]!) / 65536, 10);
          expect(-size.width * visual.pivot.x).toBeCloseTo(frame.rawMatrix[4]! / 20, 10);
          expect(-size.height * visual.pivot.y).toBeCloseTo(frame.rawMatrix[5]! / 20, 10);
        }
      );
      evidence.planets.forEach(
        (frame: {
          frameNumber: number;
          mediaSha256: string;
          pivot: { x: number; y: number };
          nativeSize: { width: number; height: number };
        }) => {
          const visual = spatial.visuals.planets.find(visual => visual.visualTypeId === frame.frameNumber)!;
          expect(visual.nativeSize).toEqual(frame.nativeSize);
          expect(visual.pivot).toEqual({ ...frame.pivot, status: 'verified' });
          expect(hash(readFileSync(`modules/bm1/public/game/${visual.image}`))).toBe(frame.mediaSha256);
        }
      );
      expect(spatial.visuals.entities.find(visual => visual.entityDefinitionId === 15)).toMatchObject({
        axisScale: { x: 1, y: 61547 / 65536 },
      });
    }
  );

  it.skipIf(!hasRecoveryEvidence)(
    'rejects source skew, reflection and empty axes instead of silently approximating them',
    () => {
      const size = { width: 100, height: 100 };
      expect(() => worldFrameGeometry([65536, 1, 0, 65536, -100, -100], size)).toThrow('skewed');
      expect(() => worldFrameGeometry([65536, 0, 1, 65536, -100, -100], size)).toThrow('skewed');
      expect(() => worldFrameGeometry([-65536, 0, 0, 65536, -100, -100], size)).toThrow('reflected');
      expect(() => worldFrameGeometry([65536, 0, 0, 0, -100, -100], size)).toThrow('empty');
    }
  );
});
