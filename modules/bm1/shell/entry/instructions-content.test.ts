/** The tutorial pages: their control graph, their published artwork and their
 * verbatim prose. Comparisons with the extracted original skip in a published
 * clone, where that evidence is absent. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readLocalJson } from '../../../../tests/fixtures/local-evidence';
import paths from '../../runtime-asset-paths.json';
import { hasRecoveryEvidence, type HashedFile } from '../../tests/recovery-evidence';
import { createEntryController } from './entry-controller';
import { instructionPages, InstructionsContentSchema, type InstructionAction } from './instructions-content';
import raw from './instructions-data.json';

const provenance = readLocalJson('modules/bm1/recovery/ui/asset-provenance.json');
const baseline = readLocalJson('analysis/bm1/EXCEPTIONAL_GLYPH_BASELINE.json');
const hasBaseline = hasRecoveryEvidence && baseline !== undefined;
const actions = (page: number) =>
  instructionPages.find(candidate => candidate.page === page)!.controls.map(control => control.action);
const target = (page: number, action: InstructionAction) =>
  ({ next: page + 1, previous: page - 1, menu: 'UI-03' })[action];

describe('tutorial pages', () => {
  it('reaches pages 1 to 12 only, following Next and Previous from page 1', () => {
    const reached = new Set<number>([1]);
    const visit = (page: number): void =>
      actions(page)
        .filter(action => action !== 'menu')
        .map(action => target(page, action) as number)
        .filter(next => !reached.has(next))
        .forEach(next => {
          reached.add(next);
          visit(next);
        });
    visit(1);
    expect([...reached].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(instructionPages.map(page => page.page)).toEqual([...reached].sort((a, b) => a - b));
  });

  it('offers Main Menu on every page, Next on pages 1-11 and Previous on pages 2-12', () => {
    instructionPages.forEach(({ page }) => {
      expect(actions(page).filter(action => action === 'menu')).toHaveLength(1);
      expect(actions(page).includes('next')).toBe(page !== 12);
      expect(actions(page).includes('previous')).toBe(page !== 1);
    });
  });

  it('rejects content that adds or drops a page control', () => {
    const missingNext = structuredClone(raw);
    missingNext.pages[4]!.controls = missingNext.pages[4]!.controls.filter(control => control.action !== 'next');
    expect(() => InstructionsContentSchema.parse(missingNext)).toThrow(/page 5 has the wrong Next/);
    const extraNext = structuredClone(raw);
    extraNext.pages[11]!.controls.push({ ...extraNext.pages[10]!.controls.find(c => c.action === 'next')! });
    expect(() => InstructionsContentSchema.parse(extraNext)).toThrow(/page 12 has the wrong Next/);
    const noMenu = structuredClone(raw);
    noMenu.pages[0]!.controls = noMenu.pages[0]!.controls.filter(control => control.action !== 'menu');
    expect(() => InstructionsContentSchema.parse(noMenu)).toThrow(/page 1 needs exactly one Main Menu/);
    const spare = structuredClone(raw);
    spare.pages.push({ ...structuredClone(spare.pages[11]!), page: 13, asset: 'instructions-13.svg' });
    expect(() => InstructionsContentSchema.parse(spare)).toThrow(/Expected 12 tutorial pages/);
  });

  it('opens on page 1, pages within 1-12 and resets when the route changes', () => {
    const entry = createEntryController();
    expect(entry.turnInstructions('next')).toBe(false);
    entry.open('instructions');
    expect(entry.turnInstructions('previous')).toBe(false);
    Array.from({ length: 11 }).forEach(() => expect(entry.turnInstructions('next')).toBe(true));
    expect(entry.getSnapshot().instructionsPage).toBe(12);
    expect(entry.turnInstructions('next')).toBe(false);
    expect(entry.turnInstructions('previous')).toBe(true);
    expect(entry.getSnapshot().instructionsPage).toBe(11);
    entry.return();
    expect(entry.getSnapshot()).toMatchObject({ route: 'menu', instructionsPage: 1 });
    entry.open('instructions');
    expect(entry.getSnapshot().instructionsPage).toBe(1);
  });

  it.skipIf(!hasBaseline)('matches the source edge table, control bounds and prose of each reachable frame', () => {
    const { tutorial, states, containers } = baseline;
    expect(instructionPages.map(page => page.page)).toEqual(tutorial.reachable);
    expect(tutorial.spare).toEqual([13, 14, 15]);
    const fields = containers.find((container: { stream: string }) => container.stream === 'Page 6').fields as {
      offset: number;
      text: string;
    }[];
    instructionPages.forEach(({ page, controls, text }) => {
      const edges = tutorial.edges.filter((edge: { from: number }) => edge.from === page);
      expect(
        controls.map(control => ({ from: page, to: target(page, control.action), scriptOffset: control.scriptOffset }))
      ).toEqual(expect.arrayContaining(edges));
      expect(controls).toHaveLength(edges.length);
      const state = states.find(
        (candidate: { id: string; frame: number }) => candidate.id === 'UI-08' && candidate.frame === page
      );
      controls.forEach(control => {
        const source = state.controls.find(
          (candidate: { scriptOffset: number }) => candidate.scriptOffset === control.scriptOffset
        );
        expect(control.bounds).toEqual(
          source.geometry.map((geometry: { stageBounds: unknown }) => geometry.stageBounds)
        );
      });
      text.forEach(field =>
        expect(field.text).toBe(
          fields.find(source => source.offset === field.sourceOffset)!.text.replaceAll('\r', '\n')
        )
      );
    });
  });

  it.skipIf(!hasRecoveryEvidence)('publishes each page with the hash recorded in its asset provenance', () => {
    const published: Readonly<Record<string, string>> = paths;
    instructionPages.forEach(({ page, asset }) => {
      const target = published[`assets/entry/${asset}`]!;
      expect(target).toBe(`assets/ui/entry/instructions/page-${String(page).padStart(2, '0')}.svg`);
      const bytes = readFileSync(path.resolve('modules/bm1/public/game', target));
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(
        provenance.assets.find((file: HashedFile) => file.file === asset).sha256
      );
      expect(bytes.toString()).not.toMatch(/<text\b|<script\b|<foreignObject\b|href="(?!data:)/);
    });
  });
});
