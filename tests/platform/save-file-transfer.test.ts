/** S20 file boundary: imports publish only a valid selected-module snapshot. */
import { describe, expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { SAVE_SCHEMA_VERSION } from '../../src/persistence/save-snapshot';
import { exportCurrentGameJson, parseGameJson, readGameFile } from '../../src/platform/browser/save-file-transfer';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';

const gameModule = createGameModule(demo, rules);
const create = () => {
  const store = createAppStore(gameModule);
  store.getState().startGame('surveyor');
  return store;
};

describe('save file transfer', () => {
  it('exports a portable JSON file and resumes the same gameplay after import', () => {
    const first = create();
    Array.from({ length: 5 }).forEach(() =>
      first.getState().advanceWorld({
        ...IDLE_PLAYER_CONTROLS,
        accelerate: true,
      })
    );
    const json = exportCurrentGameJson(first);
    expect(JSON.parse(json)).toMatchObject({ saveSchemaVersion: SAVE_SCHEMA_VERSION, module: { id: 'demo' } });
    const reopened = createAppStore(gameModule);
    reopened.getState().restoreSaveSnapshot(parseGameJson(json));
    expect(reopened.getState().world).toEqual(first.getState().world);
    expect(reopened.getState().screen).toBe('game');
    expect(reopened.getState().sessionRevision).toBe(1);
    [first, reopened].forEach(store => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
    expect(reopened.getState().world).toEqual(first.getState().world);
  });

  it('rejects malformed, incompatible and oversized files without publication', async () => {
    const live = create();
    const before = live.getState();
    let publications = 0;
    const unsubscribe = live.subscribe(() => {
      publications += 1;
    });
    expect(() => live.getState().restoreSaveSnapshot(parseGameJson('{'))).toThrow('valid JSON');
    const incompatible = JSON.parse(exportCurrentGameJson(live));
    incompatible.module.version = 'another-version';
    expect(() => live.getState().restoreSaveSnapshot(parseGameJson(JSON.stringify(incompatible)))).toThrow(
      'incompatible'
    );
    await expect(readGameFile({ size: 16 * 1024 * 1024 + 1 } as File)).rejects.toThrow('too large');
    unsubscribe();
    expect(live.getState()).toBe(before);
    expect(publications).toBe(0);
  });
});
