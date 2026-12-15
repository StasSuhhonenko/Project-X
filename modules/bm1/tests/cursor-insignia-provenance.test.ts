import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hasLocalEvidence, readLocalJson, requireLocal } from '../../../tests/fixtures/local-evidence';
import cursor from '../shell/cursor/cursor-art.json';
import art from '../shell/insignia/insignia-art.json';

const provenancePath = 'modules/bm1/recovery/ui/cursor-insignia-provenance.json';
const provenance = readLocalJson(provenancePath);
const available = hasLocalEvidence(
  provenancePath,
  'modules/bm1/tools/recover-bm1-cursor-insignia.cjs',
  'flashtrek_sourcecode original/Broken Mirror/BROKENMIRROR.fla',
  'analysis/bm1/source-index.json',
  ...[133, 134, 135, 136, 137, 138, 330, 204, 248].map(id => `analysis/bm1/media/Media-${id}.png`),
  ...(provenance?.scripts ?? []).map((script: { file: string }) => `analysis/bm1/${script.file}`)
);

describe.skipIf(!available)('original cursor and insignia evidence', () => {
  it('redecodes the source transforms and alpha and preserves every exported bitmap byte', () => {
    expect(requireLocal('modules/bm1/tools/recover-bm1-cursor-insignia.cjs').recover()).toEqual(provenance);
    const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
    provenance.frames.forEach(
      (frame: {
        raceId: number;
        source: string;
        file: string;
        sha256: string;
        width: number;
        height: number;
        transform: unknown;
      }) => {
        expect(hash(readFileSync(frame.source))).toBe(frame.sha256);
        expect(hash(readFileSync(`modules/bm1/public/game/assets/ui/race/${frame.file}`))).toBe(frame.sha256);
        expect(art.frames.find(row => row.raceId === frame.raceId)).toMatchObject({
          file: frame.file,
          width: frame.width,
          height: frame.height,
          transform: frame.transform,
        });
      }
    );
    expect(hash(readFileSync(`modules/bm1/public/game/assets/ui/cursor/${cursor.file}`))).toBe(
      provenance.cursor.sha256
    );
    expect(art.instances).toEqual(provenance.instances);
    expect(art.instances.minimap.alpha).toBe(0.25);
    expect(cursor.hotspot).toEqual({ x: 3.35, y: 1.45 });
    expect(cursor.scale).toBe(49061 / 65536);
  });
});
