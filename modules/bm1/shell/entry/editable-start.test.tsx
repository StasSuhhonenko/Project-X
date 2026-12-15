/** Editable starts preserve typed identity and reuse the published entry artwork. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GameModuleSchema } from '@engine/content/schemas/game-module';
import { readLocalJson } from '../../../../tests/fixtures/local-evidence';
import raw from '../../public/game/module.json';
import { hasRecoveryEvidence, type HashedFile } from '../../tests/recovery-evidence';
import { hudContent } from '../hud/hud-content';
import { createIdentityReadModel } from '../hud/identity-read-model';
import { EditableSourceInput, hasUnsupportedSourceGlyph, SourceIdentityText } from './editable-source-input';
import { createEditableStartController, editableStartFields } from './editable-start';
import { createEntryController } from './entry-controller';

const provenance = readLocalJson('modules/bm1/recovery/ui/editable-start-provenance.json');

const definition = GameModuleSchema.parse(raw);
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

describe('editable source start presentation', () => {
  it('clears presentation names and display resources at the source reset', () => {
    const drafts = createEditableStartController();
    drafts.edit('captainName', 'Ada');
    drafts.edit('shipName', 'Voyager');
    drafts.edit('governmentName', 'Independent');
    drafts.preview('earth');
    drafts.reset();
    expect(drafts.getSnapshot()).toEqual({ captainName: '', shipName: '', governmentName: '', resources: '' });
  });
  it('reconstructs display resources on Select without granting identity a resource field', () => {
    const drafts = createEditableStartController();
    const entry = createEntryController();
    entry.open('start');
    entry.choose('earth');
    drafts.preview(entry.getSnapshot().selection);
    entry.preview();
    expect(drafts.getSnapshot().resources).toBe('Latinum: 1500\nDeuranium: 0\nAntimatter: 5\nDilithium:');
    expect(drafts.edit('resources', 'anything = 999999999999; 🚀')).toBe(true);
    expect(drafts.identity()).toEqual({ captainName: '', shipName: '', governmentName: '' });
    entry.return();
    drafts.preview(entry.getSnapshot().selection);
    entry.preview();
    expect(drafts.getSnapshot().resources).toContain('Deuranium: 5');
    expect(drafts.getSnapshot().resources).not.toContain('999999');
    entry.return();
    entry.choose('neutral');
    drafts.preview(entry.getSnapshot().selection);
    expect(drafts.getSnapshot().resources).toContain('Deuranium: 0');
  });
  it('retains exact whitespace and blank names through local routes, with isolated fresh defaults', () => {
    const draft = createEditableStartController();
    draft.edit('captainName', '  Captain  ');
    draft.edit('shipName', '');
    draft.edit('governmentName', 'My 🚀 government');
    draft.preview('borg');
    draft.preview('neutral-entry');
    expect(draft.identity()).toEqual({ captainName: '  Captain  ', shipName: '', governmentName: 'My 🚀 government' });
    expect(Object.isFrozen(draft.identity())).toBe(true);
    const before = draft.getSnapshot();
    expect(draft.edit('captainName', 'one\ntwo')).toBe(false);
    expect(draft.edit('unrestricted' as never, 'x')).toBe(false);
    expect(draft.getSnapshot()).toBe(before);
    expect(createEditableStartController().identity()).toEqual({ captainName: '', shipName: '', governmentName: '' });
    const long = 'x'.repeat(5000);
    draft.edit('shipName', long);
    expect(draft.identity().shipName).toBe(long);
  });
  it('renders actual single-line editable controls with authenticated glyphs and explicit fallback support', () => {
    const field = editableStartFields.find(field => field.offset === 38700)!;
    const markup = renderToStaticMarkup(
      createElement(EditableSourceInput, { field, label: 'Captain name', value: 'Captain', onChange: () => undefined })
    );
    expect(markup).toContain('data-source-input="38700"');
    expect(markup).toContain('<input');
    expect(markup).toContain('data-game-input="blocked"');
    expect(markup).toContain('<path');
    expect(markup).not.toMatch(/readOnly|maxLength|<text\b/);
    expect(hasUnsupportedSourceGlyph('Élodie €')).toBe(false);
    expect(hasUnsupportedSourceGlyph('Captain 🚀')).toBe(true);
    const fallback = renderToStaticMarkup(
      createElement(EditableSourceInput, {
        field,
        label: 'Captain name',
        value: 'Captain 🚀',
        onChange: () => undefined,
      })
    );
    expect(fallback).toContain('bm1-source-input-fallback');
    expect(fallback).toContain('Captain 🚀');
  });
  it('uses the actual committed captain/ship writers without changing immutable government definitions', () => {
    const government = definition.governments;
    const identity = Object.freeze({ captainName: '  Ada ', shipName: '', governmentName: 'Private government', raceId: 8 });
    const texts = createIdentityReadModel(identity, 44, definition);
    expect(texts).toEqual({ playername: '  Ada ', playership: ', Borg Cube' });
    expect(createIdentityReadModel(null, 44, definition)).toEqual({ playername: '', playership: '' });
    expect(() => createIdentityReadModel(identity, -999, definition)).toThrow(/vessel/);
    expect(definition.governments).toBe(government);
    const field = hudContent.planes[0]!.fields.find(field => field.variable === 'playername')!;
    const fallback = renderToStaticMarkup(createElement(SourceIdentityText, { field, text: 'Ada 🚀' }));
    expect(fallback).toContain('data-hud-text="Ada 🚀"');
    expect(fallback).toContain('<text');
    expect(renderToStaticMarkup(createElement(SourceIdentityText, { field, text: 'Ada' }))).toContain('<path');
  });
  it.skipIf(!hasRecoveryEvidence)(
    'authenticates every original and additive plane, removing only the four exact receiver groups',
    () => {
      expect(provenance.assets).toHaveLength(11);
      provenance.assets.forEach((asset: HashedFile & { originalFile: string; originalSha256: string }) => {
        const original = readFileSync(new URL('../../recovery/ui/assets/' + asset.originalFile, import.meta.url));
        const clean = readFileSync(new URL('../../recovery/ui/assets/' + asset.file, import.meta.url));
        expect(digest(original)).toBe(asset.originalSha256);
        expect(digest(clean)).toBe(asset.sha256);
        let expected = original.toString();
        editableStartFields.forEach(field => {
          const marker = `<g transform="matrix(1 0 0 1 ${field.x} ${field.y})"><svg `;
          const start = expected.indexOf(marker),
            end = expected.indexOf('</svg></g>', start);
          expect(start).toBeGreaterThan(-1);
          expect(end).toBeGreaterThan(start);
          expected = expected.slice(0, start) + expected.slice(end + '</svg></g>'.length);
        });
        expect(clean.toString()).toBe(expected);
      });
    }
  );
});
