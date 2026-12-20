import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { readLocalJson } from '../../../tests/fixtures/local-evidence';
import pack from '../public/game/module.json';
import { hasRecoveryEvidence } from './recovery-evidence';

const provenance = readLocalJson('modules/bm1/recovery/ui/asteroid-provenance.json') as
  | {
      map: {
        placements: { systemId: number; dx: number; dy: number }[];
        omittedAsteroidSystemId: number;
        frames: number[];
      };
      emptyLayers: { shape: { edges: unknown[]; fills: unknown[] } }[];
      flashArt: { mediaId: number };
    }
  | undefined;

it.skipIf(!hasRecoveryEvidence)('authenticates asteroid preparation and verifies --check without writes', () => {
  expect(() =>
    execFileSync(process.execPath, ['modules/bm1/recovery/ui/prepare-asteroid-art.cjs', '--check'])
  ).not.toThrow();
});
it.skipIf(!provenance)('preserves the source map placements and their qualified join to eight asteroid systems', () => {
  const placements = provenance!.map.placements;
  expect(placements.map(row => row.systemId).sort((a, b) => a - b)).toEqual([5, 9, 24, 27, 28, 42, 45, 50]);
  placements.forEach(row => {
    expect(Math.hypot(row.dx, row.dy)).toBeLessThan(8);
    expect(pack.systems.find(system => system.id === row.systemId)?.planet.hasAsteroids).toBe(true);
  });
  expect(provenance!.map.omittedAsteroidSystemId).toBe(33);
  expect(provenance!.map.frames).toEqual([7, 8]);
  expect(provenance!.emptyLayers.every(row => row.shape.edges.length === 0 && row.shape.fills.length === 0)).toBe(true);
  expect(provenance!.flashArt.mediaId).toBe(96);
});
it.skipIf(!provenance)('prepares transparent flash endpoints and the exact middle transforms', () => {
  const assets = new URL('../recovery/ui/asteroid-assets/', import.meta.url);
  const first = readFileSync(new URL('harvest-3.svg', assets), 'utf8');
  const middle = readFileSync(new URL('harvest-9.svg', assets), 'utf8');
  const last = readFileSync(new URL('harvest-16.svg', assets), 'utf8');
  expect(first).toContain('0 0 0 0 0');
  expect(last).toContain('0 0 0 0 0');
  expect(middle).toContain('matrix(1.39154052734375 0 0 1.39154052734375 2.55 4.05)');
  expect(middle).toContain('matrix(1 0 0 0.3626708984375 -32.5 -27.2)');
});
