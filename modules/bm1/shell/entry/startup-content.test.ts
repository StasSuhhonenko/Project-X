import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hasLocalEvidence, requireLocal } from '../../../../tests/fixtures/local-evidence';
import { startupContent, StartupContentSchema } from './startup-content';
import raw from './startup-data.json';

const tool = 'modules/bm1/recovery/ui/prepare-startup-assets.cjs';
const evidence = hasLocalEvidence(tool, 'analysis/bm1', 'flashtrek_sourcecode original/Broken Mirror/BROKENMIRROR.fla');
describe('startup content boundary and source provenance', () => {
  it('rejects invalid source timing, missing labels and active preloader markup', () => {
    expect(() => StartupContentSchema.parse({ ...raw, fps: 0 })).toThrow();
    expect(() => StartupContentSchema.parse({ ...raw, labels: raw.labels.slice(1) })).toThrow();
    expect(() =>
      StartupContentSchema.parse({ ...raw, preloaderSvg: ['<svg onload="alert(1)">', ...raw.preloaderSvg.slice(1)] })
    ).toThrow();
  });
  it('publishes the authenticated passive source planes', () => {
    startupContent.assets.forEach(asset => {
      const svg = readFileSync(new URL(`../../public/game/assets/ui/entry/${asset.file}`, import.meta.url));
      expect(createHash('sha256').update(svg).digest('hex')).toBe(asset.sha256);
      expect(svg.toString()).not.toMatch(/<text\b|<script\b|<foreignObject\b|href="(?!data:)/);
    });
  });
  it.skipIf(!evidence)('reproduces all spans, hashes and source planes directly from preserved FLA evidence', () => {
    const recovered = requireLocal(tool).recoverStartup();
    expect(recovered.data).toEqual(raw);
    recovered.assets.forEach((asset: { file: string; svg: string }) => {
      expect(readFileSync(new URL(`../../recovery/ui/startup-assets/${asset.file}`, import.meta.url), 'utf8')).toBe(
        asset.svg
      );
    });
    expect(raw.labels.map(label => [label.start, label.finish])).toEqual([
      [60, 62],
      [63, 65],
      [66, 68],
      [69, 71],
      [72, 74],
      [75, 77],
      [78, 80],
      [81, 83],
      [84, 86],
    ]);
    expect(raw.evidence.loadingFields.map(field => field.offset)).toEqual([84578, 84711, 85009, 85142]);
  });
});
