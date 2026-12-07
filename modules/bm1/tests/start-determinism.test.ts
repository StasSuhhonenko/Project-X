/** Every authored start resumes identically from a JSON save and restarts
 * without state inherited from the previous session. One table covers all
 * starts so a new start gets this check without another copied test. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { IDLE_PLAYER_CONTROLS } from '@engine/simulation/commands/player-controls';
import { rules } from '../rules';

const module = createGameModule(JSON.parse(readFileSync('modules/bm1/public/game/module.json', 'utf8')), rules);
const startIds = module.definition.starts.map(start => start.id);

it.each(startIds)('%s continues deterministically after JSON restore and restarts fresh', startId => {
  const first = createAppStore(module);
  first.getState().startGame(startId);
  Array.from({ length: 13 }).forEach(() =>
    first.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, accelerate: true })
  );
  const saved = JSON.parse(JSON.stringify(first.getState().captureSaveSnapshot()));
  const restored = createAppStore(module);
  restored.getState().restoreSaveSnapshot(saved);
  [first, restored].forEach(store =>
    Array.from({ length: 17 }).forEach(() => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS))
  );
  expect(restored.getState().world).toEqual(first.getState().world);

  // Play a different start in between so leftovers from either session would show.
  const fresh = createAppStore(module);
  fresh.getState().startGame(startId);
  first.getState().startGame(startIds.find(id => id !== startId)!);
  first.getState().startGame(startId);
  expect(first.getState().world).toEqual(fresh.getState().world);
  expect(saved.world).not.toEqual(first.getState().world);
});
