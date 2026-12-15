/** Input intent sampled once per fixed simulation frame. */
import { z } from 'zod';
import { devFreeze } from '../dev-checks';

/**
 * Commands are validated at external boundaries and inferred from this schema.
 * Keyboard input already constructs booleans, while future gamepad, replay, or
 * network adapters can use the same contract without duplicating its shape.
 */
export const PlayerControlsSchema = z
  .object({
    accelerate: z.boolean(),
    decelerate: z.boolean(),
    turnLeft: z.boolean(),
    turnRight: z.boolean(),
    zoomOut: z.boolean().optional(),
    zoomIn: z.boolean().optional(),
    /** Held primary-fire input; sampled once per fixed tick. */
    firePrimary: z.boolean().optional(),
    fireSecondary: z.boolean().optional(),
    fireTertiary: z.boolean().optional(),
    /** Session input preference; absent unless the selected client supplies it. */
    assistedTargeting: z.boolean().optional(),
  })
  .strict()
  .readonly();

export type PlayerControls = z.infer<typeof PlayerControlsSchema>;

/** Every held flag name; one list so input sources cannot drift from the schema. */
export const PLAYER_CONTROL_FLAGS = PlayerControlsSchema.unwrap().keyof().options;
export type PlayerControlFlag = (typeof PLAYER_CONTROL_FLAGS)[number];

/**
 * Merge samples from several input sources (keyboard, touch) into one command.
 * A flag is held when any source holds it, so lifting a key on one device never
 * cancels a hold on another.
 */
export function combinePlayerControls(...sources: readonly PlayerControls[]): PlayerControls {
  return Object.fromEntries(
    PLAYER_CONTROL_FLAGS.map(flag => [flag, sources.some(source => source[flag] === true)])
  ) as PlayerControls;
}

export const IDLE_PLAYER_CONTROLS: PlayerControls = devFreeze({
  accelerate: false,
  decelerate: false,
  turnLeft: false,
  turnRight: false,
  zoomOut: false,
  zoomIn: false,
  firePrimary: false,
});
