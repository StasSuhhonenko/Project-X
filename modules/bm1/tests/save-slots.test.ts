/** BM1's six game slots: captions as Flash showed them, the original refusal,
 * claims on New Game and import, and no manual save. */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createEntryStartIntent } from '@engine/app/entry-start-intent';
import { createSaveSession } from '@engine/app/save-session';
import { createGameModule } from '@engine/content/game-module';
import { parseSaveSlotPolicy } from '@engine/persistence/save-slot-policy';
import { createSaveSnapshot } from '@engine/persistence/save-snapshot';
import { createIndexedDbSaveSlots } from '@engine/platform/browser/indexeddb-save-slot';
import { hasLocalEvidence } from '../../../tests/fixtures/local-evidence';
import { createMemoryIndexedDb } from '../../../tests/fixtures/memory-indexeddb';
import { GAME_SLOT_IDS, gameSlotCaption, NO_OPEN_GAME_SLOTS, saveSlots } from '../features/save-slots/save-slots';
import pack from '../public/game/module.json';
import { rules } from '../rules';

const game = createGameModule(pack, rules);
const policy = parseSaveSlotPolicy(saveSlots);
const DATABASE = `project-x-save-${game.definition.id}`;
const NEW_GAME_SCRIPT = 'analysis/bm1/scripts/Page-2-36965.as';
const names = { captainName: 'Kirk', shipName: 'Enterprise', governmentName: 'Federation' };

function savedGame(identity = names) {
  const store = createAppStore(game);
  store.getState().startGame('earth-officer', identity);
  return createSaveSnapshot(store.getState().world!, 'earth-officer', game);
}

function setup() {
  const memory = createMemoryIndexedDb();
  const store = createAppStore(game);
  const session = createSaveSession({
    store,
    gameModule: game,
    policy,
    storage: createIndexedDbSaveSlots(game.definition.id, policy.slotIds, memory.factory),
    isSaveBlocked: () => false,
    download: vi.fn(),
  });
  const settle = () => vi.waitFor(() => expect(session.getSnapshot().busy).toBe(false));
  return { memory, store, session, settle };
}

describe('BM1 game slots', () => {
  it('declares six slots that autosave on arrival, claim on New Game and import, with no manual save', () => {
    expect(policy.slotIds).toEqual([...GAME_SLOT_IDS]);
    expect(policy.slotIds).toHaveLength(6);
    expect(policy).toMatchObject({ claimOnStart: true, claimOnImport: true, manualSave: false, autosave: 'arrival' });
    expect(setup().session.manualSaveAllowed).toBe(false);
  });

  it('captions a slot with the three names joined by commas, as Array.toString did', () => {
    expect(gameSlotCaption(savedGame())).toBe('Kirk,Enterprise,Federation');
    expect(gameSlotCaption(savedGame({ captainName: '', shipName: 'Ship', governmentName: '' }))).toBe(',Ship,');
  });

  it.skipIf(!hasLocalEvidence(NEW_GAME_SCRIPT))('uses the original refusal text verbatim', () => {
    expect(readFileSync(NEW_GAME_SCRIPT, 'utf8')).toContain(`itemdesc = "${NO_OPEN_GAME_SLOTS}";`);
  });

  it('starts New Game in the first empty slot and refuses when all six hold games', async () => {
    const { memory, store, session, settle } = setup();
    const json = JSON.stringify(savedGame());
    memory.seed(DATABASE, 2, { gameslot1: json, gameslot2: json });
    createEntryStartIntent(store, 0, session.startNewGame)('earth-officer', names);
    await settle();
    expect(store.getState().screen).toBe('game');
    expect(session.getSnapshot().currentSlotId).toBe('gameslot3');

    store.getState().returnToMenu();
    memory.seed(DATABASE, 2, Object.fromEntries(GAME_SLOT_IDS.map(id => [id, json])));
    createEntryStartIntent(store, store.getState().sessionRevision, session.startNewGame)('earth-officer', names);
    await settle();
    expect(store.getState().screen).toBe('main-menu');
    expect(session.getSnapshot().startRefusal).toBe(NO_OPEN_GAME_SLOTS);
  });

  it('moves the old single browser save into the first slot', async () => {
    const { memory, session } = setup();
    memory.seed(DATABASE, 1, { active: JSON.stringify(savedGame()) });
    await session.refresh();
    expect(session.getSnapshot().slots?.[0]).toMatchObject({ state: 'saved', caption: 'Kirk,Enterprise,Federation' });
    expect(Object.keys(memory.records(DATABASE))).toEqual(['gameslot1']);
  });
});
