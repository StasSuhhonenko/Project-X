/** Module-declared browser save-slot policy, validated where a module supplies it. */
import { z } from 'zod';
import type { GameModuleDefinition } from '../content/schemas/game-module';
import type { SaveSnapshot } from './save-snapshot';

/** The single record kept for a module without a slot policy. */
export const SINGLE_SAVE_SLOT_ID = 'active';

const SlotIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]*$/);
const MessageSchema = z.string().trim().min(1).max(500);

/** Longest caption a slot listing shows, in characters. */
const MAX_CAPTION_LENGTH = 200;

/**
 * Bound a module caption for display. Saved names have no length limit, so a
 * long caption is shortened rather than rejected: the save itself stays valid
 * and loadable. A caption that is not a string is a module bug and throws.
 */
export function boundSaveSlotCaption(caption: unknown): string {
  if (typeof caption !== 'string') throw new Error('A save slot caption must be text.');
  if (caption.length <= MAX_CAPTION_LENGTH) return caption;
  return `${caption.slice(0, MAX_CAPTION_LENGTH - 1)}…`;
}

export const SaveSlotPolicySchema = z
  .object({
    /** Slot IDs in display order. These are storage keys, never shown. */
    slotIds: z
      .array(SlotIdSchema)
      .min(1)
      .max(16)
      .refine(ids => new Set(ids).size === ids.length, 'Save slot IDs must be distinct.')
      .readonly(),
    /** Describe a snapshot, already validated against `definition`, for slot listings. */
    caption: z.custom<(snapshot: SaveSnapshot, definition: GameModuleDefinition) => string>(
      value => typeof value === 'function',
      {
        message: 'A save slot policy needs a caption function.',
      }
    ),
    /** Starting a new game takes the first empty slot, or is refused. */
    claimOnStart: z.boolean(),
    /** Importing a file takes the first empty slot, or is refused. */
    claimOnImport: z.boolean(),
    /** The player can write the current game into a slot on request. */
    manualSave: z.boolean(),
    /** `arrival`: write the game's slot after each arrival in a new system settles. */
    autosave: z.enum(['arrival', 'never']),
    /** Shown when a claim finds every slot occupied. */
    noFreeSlotMessage: MessageSchema,
  })
  .strict()
  .readonly();

export type SaveSlotPolicy = z.infer<typeof SaveSlotPolicySchema>;
export type SaveSlotPolicyInput = z.input<typeof SaveSlotPolicySchema>;

export function parseSaveSlotPolicy(input: unknown): SaveSlotPolicy {
  return SaveSlotPolicySchema.parse(input);
}
