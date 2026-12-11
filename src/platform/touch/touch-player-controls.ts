/**
 * The touch counterpart of the keyboard controls: on-screen controls press and
 * release `PlayerControls` flags, and the frame loop samples them once per tick.
 */
import {
  PLAYER_CONTROL_FLAGS,
  type PlayerControlFlag,
  type PlayerControls,
} from '../../simulation/commands/player-controls';

export interface TouchPlayerControls {
  readonly press: (flag: PlayerControlFlag) => void;
  readonly release: (flag: PlayerControlFlag) => void;
  readonly sample: () => PlayerControls;
  /**
   * Clear held flags whenever the presentation transfers flight ownership. A
   * finger still resting on a control must lift and press again, matching the
   * keyboard.
   */
  readonly reset: () => void;
}

export function createTouchPlayerControls(): TouchPlayerControls {
  const pressed = new Set<PlayerControlFlag>();
  return Object.freeze({
    press: (flag: PlayerControlFlag) => {
      pressed.add(flag);
    },
    release: (flag: PlayerControlFlag) => {
      pressed.delete(flag);
    },
    sample: () => Object.fromEntries(PLAYER_CONTROL_FLAGS.map(flag => [flag, pressed.has(flag)])) as PlayerControls,
    reset: () => pressed.clear(),
  });
}
