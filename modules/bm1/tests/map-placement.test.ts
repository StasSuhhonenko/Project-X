/** Verify the two named map markers against bounded original FLA records. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { requireLocal } from '../../../tests/fixtures/local-evidence';
import { hasRecoveryEvidence } from './recovery-evidence';

const { streams } = requireLocal('modules/bm1/tools/inspect-bm1.cjs') ?? {};
const { readMarker, recover } = requireLocal('modules/bm1/tools/recover-bm1-map-placements.cjs') ?? {};
const symbol: Buffer = streams?.find((stream: { name: string }) => stream.name === 'Symbol 3')?.data;
const script = hasRecoveryEvidence ? readFileSync('analysis/bm1/scripts/Symbol-3-52442.as', 'latin1') : '';

describe('bounded BM1 galaxy-map placement recovery', () => {
  it.skipIf(!hasRecoveryEvidence)('matches preserved evidence and signed twip positions for both named clips', () => {
    const result = recover();
    expect(result).toEqual(JSON.parse(readFileSync('analysis/bm1/MAP_PLACEMENT_RECOVERY.json', 'utf8')));
    expect(result.markers.map((marker: { name: string; position: object }) => [marker.name, marker.position])).toEqual([
      ['planet1', { x: -67.4, y: 79.85 }],
      ['planet12', { x: -168.15, y: 138.6 }],
    ]);
  });

  it.skipIf(!hasRecoveryEvidence)('rejects changed transform, name, attached handler and truncated record', () => {
    const changed = Buffer.from(symbol);
    changed.writeInt32LE(-1347, 52367 + 16);
    expect(() => readMarker(changed, 52352, 'planet1', script)).toThrow('transform');
    expect(() => readMarker(symbol, 52352, 'planet12', script)).toThrow('planet12');
    expect(() => readMarker(symbol, 52352, 'planet1', script + ' ')).toThrow('handler');
    expect(() => readMarker(symbol.subarray(0, 52635), 52352, 'planet1', script)).toThrow('Truncated');
  });
});
