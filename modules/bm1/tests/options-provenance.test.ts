import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hasLocalEvidence, readLocalJson } from '../../../tests/fixtures/local-evidence';
import { EntryContentSchema } from '../shell/entry/entry-content';
import raw from '../shell/entry/entry-data.json';

describe('Options glyph boundary and provenance', () => {
  it('rejects swapped receiver identities and unsafe asset names', () => {
    const changed = structuredClone(raw);
    changed.options.cursor.offset = 3111;
    expect(EntryContentSchema.safeParse(changed).success).toBe(false);
    changed.options.cursor.offset = raw.options.cursor.offset;
    changed.options.cursor.file = '../cursor.svg';
    expect(EntryContentSchema.safeParse(changed).success).toBe(false);
  });

  it.skipIf(
    !hasLocalEvidence(
      'analysis/bm1/MENU_GLYPH_BASELINES.json',
      'modules/bm1/recovery/ui/asset-provenance.json',
      'modules/bm1/recovery/ui/assets/options-base.svg'
    )
  )('joins every original receiver and X fixture to reviewed passive artwork', () => {
    const evidence = readLocalJson('analysis/bm1/MENU_GLYPH_BASELINES.json');
    const provenance = readLocalJson('modules/bm1/recovery/ui/asset-provenance.json');
    const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
    expect(provenance.recoverySha256).toBe(hash(readFileSync('analysis/bm1/MENU_GLYPH_BASELINES.json')));
    expect(provenance.optionsReceivers).toHaveLength(3);
    provenance.optionsReceivers.forEach(
      (receiver: {
        name: 'background' | 'cursor' | 'quality';
        fixtureId: string;
        variable: string;
        offset: number;
        fieldSha256: string;
      }) => {
        const fixture = evidence.fixtures.find((fixture: { id: string }) => fixture.id === receiver.fixtureId);
        const fields = fixture.composition.layers.flatMap(
          (layer: { elements: { sourceField?: unknown; nestedField?: unknown }[] }) =>
            layer.elements.map(item => item.sourceField ?? item.nestedField)
        );
        const field = fields.find((field: { variable?: string } | undefined) => field?.variable === receiver.variable);
        expect(field.offset).toBe(raw.options[receiver.name].offset);
        expect(field.text).toBe('X');
        expect(hash(JSON.stringify(field))).toBe(receiver.fieldSha256);
      }
    );
    [
      raw.options.base,
      ...['background', 'cursor', 'quality'].map(name => raw.options[name as 'background' | 'cursor' | 'quality'].file),
    ].forEach(file => {
      const bytes = readFileSync('modules/bm1/recovery/ui/assets/' + file);
      expect(hash(bytes)).toBe(provenance.assets.find((asset: { file: string }) => asset.file === file).sha256);
      expect(bytes.toString()).not.toMatch(/<text\b|<script\b|<foreignObject\b|href="(?!data:)/);
    });
  });
});
