import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hasLocalEvidence, readLocalJson } from '../../../tests/fixtures/local-evidence';
import art from '../features/trade/cargo-pod-art.json';

const provenancePath = 'modules/bm1/recovery/ui/cargo-pod-provenance.json';
const hasEvidence = hasLocalEvidence(
  provenancePath,
  'analysis/bm1/media/Media-161.png',
  'analysis/bm1/scripts/Symbol-160-370.as',
  'analysis/bm1/scripts/Symbol-160-717.as'
);
describe.skipIf(!hasEvidence)('original cargo pod provenance', () => {
  it('retains the original bitmap pixels, transform and both frame scripts', () => {
    const provenance = readLocalJson(provenancePath)!;
    const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
    expect(hash(readFileSync('analysis/bm1/media/Media-161.png'))).toBe(provenance.bitmap.exportSha256);
    provenance.scripts.forEach((script: { file: string; sha256: string }) => {
      expect(hash(readFileSync(`analysis/bm1/scripts/${script.file}`))).toBe(script.sha256);
    });
    expect(art.transform).toEqual({ a: 36409 / 65536, b: 0, c: 0, d: 36409 / 65536, tx: -89 / 20, ty: -5 });
    const svg = readFileSync('modules/bm1/public/game/assets/effects/cargo/discarded-pod.svg', 'utf8');
    const bytes = Buffer.from(svg.match(/base64,([^"']+)/)![1]!, 'base64');
    expect(hash(bytes)).toBe(provenance.bitmap.exportSha256);
    expect(hash(Buffer.from(svg))).toBe(provenance.files[0].sha256);
  });
});
