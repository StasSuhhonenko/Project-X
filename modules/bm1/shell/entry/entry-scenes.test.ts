/** The entry's prepared set is exactly the union of what its views display. */
import { describe, expect, it } from 'vitest';
import { entryAsset } from './entry-content';
import { entryRoutes, entrySelections } from './entry-controller';
import { entryArtworkAssets, entryScene, entrySceneAssets } from './entry-scenes';
import { instructionPages } from './instructions-content';

describe('entry scenes', () => {
  const prepared = entryArtworkAssets();

  it('prepares every route, selection variant and tutorial page the entry can show', () => {
    entryRoutes.forEach(route =>
      entrySelections.forEach(selection =>
        instructionPages.forEach(({ page }) =>
          entrySceneAssets({ route, selection, instructionsPage: page }).forEach(asset =>
            expect(prepared).toContain(asset)
          )
        )
      )
    );
    instructionPages.forEach(({ asset }) => expect(prepared).toContain(entryAsset(asset)));
    expect(new Set(prepared).size).toBe(prepared.length);
  });

  it('shows the editable preview variant and the plain start plane', () => {
    expect(entryScene({ route: 'preview', selection: 'earth', instructionsPage: 1 }).file).toBe(
      'UI-07-earth-editable.svg'
    );
    expect(entryScene({ route: 'start', selection: 'earth', instructionsPage: 1 }).file).toBe('UI-06-earth.svg');
    expect(entryScene({ route: 'instructions', selection: 'neutral-entry', instructionsPage: 1 })).toEqual({
      plane: null,
      file: 'instructions-1.svg',
    });
    expect(entryScene({ route: 'instructions', selection: 'neutral-entry', instructionsPage: 12 }).file).toBe(
      'instructions-12.svg'
    );
  });

  it('includes control hover and pressed states of the main menu', () => {
    const menu = entryScene({ route: 'menu', selection: 'neutral-entry', instructionsPage: 1 }).plane!;
    const states = menu.controls.flatMap(control => (control.artwork ? Object.values(control.artwork) : []));
    expect(states.length).toBeGreaterThan(0);
    states.forEach(file => expect(prepared).toContain(entryAsset(file)));
  });
});
