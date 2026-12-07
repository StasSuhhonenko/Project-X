/** Recovery tests exercise structural rejection, units and preserved evidence. */
import { describe, expect, it } from 'vitest';
import { requireLocal } from '../../../tests/fixtures/local-evidence';
import { hasRecoveryEvidence } from './recovery-evidence';

const { streams } = requireLocal('modules/bm1/tools/inspect-bm1.cjs') ?? {};
const { readPlanetLayer } = requireLocal('modules/bm1/tools/lib/fla-planet-placement.cjs') ?? {};
const page: Buffer = streams?.find((stream: { name: string }) => stream.name === 'Page 1')?.data;

describe('bounded MX planet placement recovery', () => {
  it.skipIf(!hasRecoveryEvidence)('resolves the named planet layer, identity parent and exact twip translation', () => {
    const result = readPlanetLayer(page, 18458);
    expect(result.matrix).toMatchObject({ tx: 291.8, ty: 209.85, a: 1, b: 0, c: 0, d: 1 });
    expect(result).toMatchObject({ name: 'planet', libraryReference: 5, scriptOffset: 18556, nameOffset: 20931 });
    expect(result.layer).toMatchObject({ name: 'planet', parentLayerReference: 0, end: 21122 });
    expect(result.frame).toMatchObject({ duration: 1, matrix: { tx: 0, ty: 0 } });
  });

  it.skipIf(!hasRecoveryEvidence)(
    'decodes signed translations and fractional linear terms rather than returning fixed coordinates',
    () => {
      const fixture = Buffer.from(page);
      fixture.writeInt32LE(32768, 18481);
      fixture.writeInt32LE(-123, 18481 + 16);
      fixture.writeInt32LE(47, 18481 + 20);
      expect(readPlanetLayer(fixture, 18458).matrix).toMatchObject({ a: 0.5, tx: -6.15, ty: 2.35 });
    }
  );

  it.skipIf(!hasRecoveryEvidence).each([18468, 18480, 20931, 21090, 21122])(
    'rejects structural corruption at byte %i',
    offset => {
      const fixture = Buffer.from(page);
      fixture[offset] = fixture[offset]! ^ 0xff;
      expect(() => readPlanetLayer(fixture, 18458)).toThrow();
    }
  );

  it.skipIf(!hasRecoveryEvidence)('rejects a truncated record and a nonidentity enclosing frame', () => {
    expect(() => readPlanetLayer(page.subarray(0, 20935), 18458)).toThrow('Truncated');
    const fixture = Buffer.from(page);
    fixture.writeInt32LE(20, 20966 + 16);
    expect(() => readPlanetLayer(fixture, 18458)).toThrow('Nonidentity');
  });
});
