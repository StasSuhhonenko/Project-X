/** Demo browser saves: three slots written only on request, never automatically,
 * and no slot claimed when a game starts. This contrasts with modules whose
 * games own a slot from the start and save on arrival. */
import type { SaveSlotPolicyInput } from '@engine/persistence/save-slot-policy';

export const saveSlots = {
  slotIds: ['slot-1', 'slot-2', 'slot-3'],
  // "Start survey flight, tick 120": the start's menu label and the world tick.
  caption: (snapshot, definition) => {
    const start = definition.starts.find(candidate => candidate.id === snapshot.startId);
    return `${start?.label ?? snapshot.startId}, tick ${snapshot.world.tick}`;
  },
  claimOnStart: false,
  claimOnImport: false,
  manualSave: true,
  autosave: 'never',
  noFreeSlotMessage: 'Every save slot is in use. Delete one first.',
} satisfies SaveSlotPolicyInput;
