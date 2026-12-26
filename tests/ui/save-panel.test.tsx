/** The generic save controls follow the module policy; operations live in the save session. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { saveSlots as demoSaveSlots } from '../../modules/demo/save-slots';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { parseSaveSlotPolicy, type SaveSlotPolicy } from '../../src/persistence/save-slot-policy';
import { createIndexedDbSaveSlots } from '../../src/platform/browser/indexeddb-save-slot';
import { useSavePanel } from '../../src/ui/save-panel';
import { createMemoryIndexedDb } from '../fixtures/memory-indexeddb';

const gameModule = createGameModule(demo, rules);
const autosaving = parseSaveSlotPolicy({ ...demoSaveSlots, manualSave: false, autosave: 'arrival' });

function render(policy: SaveSlotPolicy | null, canSave: boolean) {
  const memory = createMemoryIndexedDb();
  const store = createAppStore(gameModule);
  let exposedSave: unknown = 'unset';
  function Harness() {
    const panel = useSavePanel({
      store,
      gameModule,
      policy,
      canSave,
      // The real adapter over an in-memory database.
      createStorage: (id, slotIds) => createIndexedDbSaveSlots(id, slotIds, memory.factory),
    });
    exposedSave = panel.slots.save;
    return panel.tools;
  }
  const html = renderToStaticMarkup(<Harness />);
  return { html, exposedSave };
}

describe('generic save controls', () => {
  it('keeps the single-slot buttons for a module without a policy', () => {
    const { html } = render(null, true);
    ['Save in browser', 'Load browser save', 'Export file', 'Import file', 'One browser slot'].forEach(text =>
      expect(html).toContain(text)
    );
  });

  it('offers no manual save for an autosaving policy, in game or on the menu', () => {
    [true, false].forEach(canSave => {
      const { html, exposedSave } = render(autosaving, canSave);
      expect(html).not.toContain('Save in browser');
      expect(html).not.toContain('Save to slot');
      expect(html).not.toContain('Load browser save');
      expect(html).toContain('Import file');
      expect(html.includes('Export file')).toBe(canSave);
      expect(exposedSave).toBeUndefined();
    });
  });

  it('exposes manual save for the demo policy', () => {
    const { html, exposedSave } = render(parseSaveSlotPolicy(demoSaveSlots), true);
    expect(html).toContain('aria-label="Save slots"');
    expect(typeof exposedSave).toBe('function');
  });
});
