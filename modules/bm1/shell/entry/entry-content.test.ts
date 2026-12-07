import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readLocalJson } from '../../../../tests/fixtures/local-evidence';
import { hasRecoveryEvidence, type HashedFile } from '../../tests/recovery-evidence';
import { EntryContentSchema } from './entry-content';
import raw from './entry-data.json';

const provenance = readLocalJson('modules/bm1/recovery/ui/asset-provenance.json');

describe('maintained entry content boundary', () => {
  it.skipIf(!hasRecoveryEvidence)(
    'authenticates Gul source planes, original Media20 preview and distinct release32492 ownership',
    () => {
      const content = EntryContentSchema.parse(raw);
      ['UI-06:gul', 'UI-07:gul'].forEach(id => {
        const plane = content.planes.find(plane => plane.id === id)!;
        const bytes = readFileSync(new URL('../../recovery/ui/assets/' + plane.asset, import.meta.url));
        expect(createHash('sha256').update(bytes).digest('hex')).toBe(
          provenance.assets.find((asset: HashedFile) => asset.file === plane.asset)!.sha256
        );
        expect(bytes.toString()).not.toMatch(/<text\b|<script\b|<foreignObject\b|href="(?!data:)/);
      });
      const preview = content.planes.find(plane => plane.id === 'UI-07:gul')!;
      expect(readFileSync(new URL('../../recovery/ui/assets/' + preview.asset, import.meta.url), 'utf8')).toContain(
        readFileSync(new URL('../../../../analysis/bm1/media/Media-20.png', import.meta.url)).toString('base64')
      );
      expect(
        content.planes
          .filter(plane => plane.id.startsWith('UI-06:'))
          .every(plane =>
            [31255, 32492].every(offset => plane.controls.some(control => control.scriptOffset === offset))
          )
      ).toBe(true);
      const changed = structuredClone(raw);
      changed.starts = changed.starts.filter(start => start.key !== 'gul');
      expect(() => EntryContentSchema.parse(changed)).toThrow(/Missing supported source start/);
    }
  );
  it.skipIf(!hasRecoveryEvidence)(
    'authenticates Cardassian glyph planes, Media329 preview and release31255 in every choice state',
    () => {
      const content = EntryContentSchema.parse(raw);
      ['UI-06:cardassian', 'UI-07:cardassian'].forEach(id => {
        const plane = content.planes.find(plane => plane.id === id)!;
        const bytes = readFileSync(new URL('../../recovery/ui/assets/' + plane.asset, import.meta.url));
        expect(createHash('sha256').update(bytes).digest('hex')).toBe(
          provenance.assets.find((asset: HashedFile) => asset.file === plane.asset)!.sha256
        );
        expect(bytes.toString()).not.toMatch(/<text\b|<script\b|<foreignObject\b|href="(?!data:)/);
      });
      const preview = content.planes.find(plane => plane.id === 'UI-07:cardassian')!;
      expect(readFileSync(new URL('../../recovery/ui/assets/' + preview.asset, import.meta.url), 'utf8')).toContain(
        readFileSync(new URL('../../../../analysis/bm1/media/Media-329.png', import.meta.url)).toString('base64')
      );
      expect(
        content.planes
          .filter(plane => plane.id.startsWith('UI-06:'))
          .every(plane => plane.controls.some(control => control.scriptOffset === 31255))
      ).toBe(true);
      const changed = structuredClone(raw);
      const selected = changed.planes.find(plane => plane.id === 'UI-06:cardassian')!;
      selected.controls.splice(
        selected.controls.findIndex(control => control.scriptOffset === 31255),
        1
      );
      expect(() => EntryContentSchema.parse(changed)).toThrow(/remain selectable/);
      const missing = structuredClone(raw);
      missing.starts = missing.starts.filter(start => start.key !== 'cardassian');
      expect(() => EntryContentSchema.parse(missing)).toThrow(/Missing supported source start/);
    }
  );
  it.skipIf(!hasRecoveryEvidence)(
    'authenticates Romulan glyph planes, Media33 preview and release27982 in every choice state',
    () => {
      const content = EntryContentSchema.parse(raw);
      ['UI-06:romulan', 'UI-07:romulan'].forEach(id => {
        const plane = content.planes.find(plane => plane.id === id)!;
        const bytes = readFileSync(new URL('../../recovery/ui/assets/' + plane.asset, import.meta.url));
        expect(createHash('sha256').update(bytes).digest('hex')).toBe(
          provenance.assets.find((asset: HashedFile) => asset.file === plane.asset)!.sha256
        );
        expect(bytes.toString()).not.toMatch(/<text\b|<script\b|<foreignObject\b|href="(?!data:)/);
      });
      const preview = content.planes.find(plane => plane.id === 'UI-07:romulan')!;
      expect(readFileSync(new URL('../../recovery/ui/assets/' + preview.asset, import.meta.url), 'utf8')).toContain(
        readFileSync(new URL('../../../../analysis/bm1/media/Media-33.png', import.meta.url)).toString('base64')
      );
      expect(
        content.planes
          .filter(plane => plane.id.startsWith('UI-06:'))
          .every(plane => plane.controls.some(control => control.scriptOffset === 27982))
      ).toBe(true);
      const changed = structuredClone(raw);
      const selected = changed.planes.find(plane => plane.id === 'UI-06:romulan')!;
      selected.controls.splice(
        selected.controls.findIndex(control => control.scriptOffset === 27982),
        1
      );
      expect(() => EntryContentSchema.parse(changed)).toThrow(/remain selectable/);
      const missing = structuredClone(raw);
      missing.starts = missing.starts.filter(start => start.key !== 'romulan');
      expect(() => EntryContentSchema.parse(missing)).toThrow(/Missing supported source start/);
    }
  );
  it.skipIf(!hasRecoveryEvidence)(
    'authenticates Ferengi glyph planes, Media18 preview and release26585 in every choice state',
    () => {
      const content = EntryContentSchema.parse(raw);
      ['UI-06:ferengi', 'UI-07:ferengi'].forEach(id => {
        const plane = content.planes.find(plane => plane.id === id)!;
        const bytes = readFileSync(new URL('../../recovery/ui/assets/' + plane.asset, import.meta.url));
        expect(createHash('sha256').update(bytes).digest('hex')).toBe(
          provenance.assets.find((asset: HashedFile) => asset.file === plane.asset)!.sha256
        );
        expect(bytes.toString()).not.toMatch(/<text\b|<script\b|<foreignObject\b|href="(?!data:)/);
      });
      const preview = content.planes.find(plane => plane.id === 'UI-07:ferengi')!;
      expect(readFileSync(new URL('../../recovery/ui/assets/' + preview.asset, import.meta.url), 'utf8')).toContain(
        readFileSync(new URL('../../../../analysis/bm1/media/Media-18.png', import.meta.url)).toString('base64')
      );
      expect(
        content.planes
          .filter(plane => plane.id.startsWith('UI-06:'))
          .every(plane => plane.controls.some(control => control.scriptOffset === 26585))
      ).toBe(true);
      const changed = structuredClone(raw);
      const selected = changed.planes.find(plane => plane.id === 'UI-06:ferengi')!;
      selected.controls.splice(
        selected.controls.findIndex(control => control.scriptOffset === 26585),
        1
      );
      expect(() => EntryContentSchema.parse(changed)).toThrow(/remain selectable/);
      const missing = structuredClone(raw);
      missing.starts = missing.starts.filter(start => start.key !== 'ferengi');
      expect(() => EntryContentSchema.parse(missing)).toThrow(/Missing supported source start/);
    }
  );
  it.skipIf(!hasRecoveryEvidence)(
    'owns Klingon release controls, passive source glyph planes and original preview ship media',
    () => {
      const content = EntryContentSchema.parse(raw);
      ['UI-06:klingon', 'UI-07:klingon'].forEach(id => {
        const plane = content.planes.find(plane => plane.id === id)!;
        const bytes = readFileSync(new URL(`../../recovery/ui/assets/${plane.asset}`, import.meta.url));
        expect(createHash('sha256').update(bytes).digest('hex')).toBe(
          provenance.assets.find((asset: HashedFile) => asset.file === plane.asset)!.sha256
        );
        expect(bytes.toString()).not.toMatch(/<text\b|<script\b|<foreignObject\b|href="(?!data:)/);
      });
      expect(
        content.planes
          .filter(plane => plane.id.startsWith('UI-06:'))
          .every(plane => plane.controls.some(control => control.scriptOffset === 25043))
      ).toBe(true);
      const preview = content.planes.find(plane => plane.id === 'UI-07:klingon')!;
      expect(readFileSync(new URL(`../../recovery/ui/assets/${preview.asset}`, import.meta.url), 'utf8')).toContain(
        readFileSync(new URL('../../../../analysis/bm1/media/Media-13.png', import.meta.url)).toString('base64')
      );
      const missing = structuredClone(raw);
      missing.starts = missing.starts.filter(start => start.key !== 'klingon');
      expect(() => EntryContentSchema.parse(missing)).toThrow(/Missing supported source start/);
    }
  );
  it('rejects drifted source action bindings before rendering controls', () => {
    const changed = structuredClone(raw);
    changed.planes[0]!.controls[0]!.scriptOffset = 5525;
    expect(() => EntryContentSchema.parse(changed)).toThrow(/reviewed route actions/);
  });
  it('rejects duplicate planes and missing preview commands atomically', () => {
    const duplicate = structuredClone(raw);
    duplicate.planes[1]!.id = duplicate.planes[0]!.id;
    expect(() => EntryContentSchema.parse(duplicate)).toThrow(/exactly one owner/);
    const missing = structuredClone(raw);
    const preview = missing.planes.find(plane => plane.id === 'UI-07:earth')!;
    preview.controls.splice(
      preview.controls.findIndex(control => control.scriptOffset === 36965),
      1
    );
    expect(() => EntryContentSchema.parse(missing)).toThrow(/Engage and Return/);
  });
  it('rejects external asset references and missing supported choices', () => {
    const changed = structuredClone(raw);
    changed.planes[0]!.asset = 'https://example.com/remote.svg';
    expect(() => EntryContentSchema.parse(changed)).toThrow();
    const missing = structuredClone(raw);
    missing.starts = missing.starts.filter(start => start.key !== 'earth');
    expect(() => EntryContentSchema.parse(missing)).toThrow(/Missing supported source start/);
  });
});
