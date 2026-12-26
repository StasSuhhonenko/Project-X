/** BM1's six game slots, as in the original's `gameslot1`..`gameslot6`.
 *
 * The original saves only on arrival in a new system (the arrival report calls
 * `savegame()` after production, income and upkeep) and has no manual save.
 * New Game takes the first empty slot without writing it, so a game that has
 * not arrived anywhere yet is lost on reload, exactly as in the original.
 * Importing a JSON file is a browser addition; it claims a slot the same way. */
import type { SaveSlotPolicyInput } from '@engine/persistence/save-slot-policy';
import type { SaveSnapshot } from '@engine/persistence/save-snapshot';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';

/** Engage's refusal when all six slots hold games (`Page-2-36965.as`). */
export const NO_OPEN_GAME_SLOTS =
  "Error: No Open Game Slots. Go to 'Play Saved' menu and erase a saved game slot, then you can begin a new game.";

/** Storage keys in Play Saved display order, named after the original SharedObjects. */
export const GAME_SLOT_IDS = ['gameslot1', 'gameslot2', 'gameslot3', 'gameslot4', 'gameslot5', 'gameslot6'] as const;

/**
 * The original stores `names = [captain, ship, government]` and assigns the
 * array to a text field, which Flash renders through Array.toString: the three
 * names joined by commas with no spaces, e.g. `Kirk,Enterprise,Federation`.
 */
export function gameSlotCaption(snapshot: SaveSnapshot): string {
  const identity = selectPlayerEntity(snapshot.world).identity;
  return [identity?.captainName ?? '', identity?.shipName ?? '', identity?.governmentName ?? ''].join(',');
}

export const saveSlots = {
  slotIds: [...GAME_SLOT_IDS],
  caption: gameSlotCaption,
  claimOnStart: true,
  claimOnImport: true,
  manualSave: false,
  autosave: 'arrival',
  noFreeSlotMessage: NO_OPEN_GAME_SLOTS,
} satisfies SaveSlotPolicyInput;
