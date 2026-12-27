/** Sample menu shortcuts at the source's 13 Hz.
 * One latch lasts 20 frames for ordinary branches and 100 for F8.
 * This transient latch owns only held keys/delay; callbacks own eligibility and
 * gameplay. Focus/visibility/readiness loss releases held input, as for P/Q. */
import { devFreeze } from '@engine/simulation/dev-checks';
import { fleetKeyboardCommands, type FleetCommand } from '../features/fleet/fleet-order-rules';

const MAIN_ROW_FIRST = 49;
const NUMPAD_FIRST = 97;

/** Convert a physical digit code to its source latch on either key edge.
 * Shift, layout and Num Lock can change the reported character during a hold;
 * the two rows share commands but keep their own source latch numbers. */
export function fleetInputCode(code: string): number | null {
  const digit = /^(Digit|Numpad)([1-8])$/.exec(code);
  if (!digit) return null;
  return (digit[1] === 'Digit' ? MAIN_ROW_FIRST : NUMPAD_FIRST) + (Number(digit[2]) - 1);
}

/** Physical punctuation positions retain Flash's Windows key-code mapping even
 * when a layout emits +, a dead accent, or a national letter at those positions. */
export function panelInputCode(event: Pick<KeyboardEvent, 'key' | 'code'>): number | null {
  if (event.code === 'Equal') return 187;
  if (event.code === 'Backquote') return 192;
  const key = event.key.toLowerCase();
  if (key === 'm') return 77;
  if (key === 'c') return 67;
  return null;
}

export function createTransportInput(
  transport: () => boolean,
  fleet?: (command: FleetCommand) => boolean,
  openTextCommand?: () => boolean,
  shortcuts?: {
    readonly map: () => void;
    readonly cargo: () => void;
    readonly toggle: () => void;
    readonly target: () => void;
    readonly hail?: () => void;
    /** Control: step the target to the next station or ship. */
    readonly cycle?: () => void;
  }
) {
  const held = new Set<number>();
  let remainingFrames = 0;
  return devFreeze({
    activate: transport,
    // The boolean form enables the Transport key only. Numeric
    // codes let the same latch retain separate main-row/numpad held states.
    key: (code: number | boolean, down = true) => {
      const physical = typeof code === 'boolean' ? 84 : code;
      const pressed = typeof code === 'boolean' ? code : down;
      if (pressed) held.add(physical);
      if (!pressed) held.delete(physical);
    },
    release: () => {
      held.clear();
      remainingFrames = 0;
    },
    // Focus transfers release keys without erasing the source hitkey countdown.
    releaseHeld: () => held.clear(),
    advance: () => {
      // Closest-target is outside hitkey in the source.
      if (held.has(187)) shortcuts?.target();
      if (remainingFrames <= 0) {
        if (held.has(84)) {
          remainingFrames = 20;
          transport();
        }
        if (remainingFrames <= 0 && held.has(77) && shortcuts) {
          remainingFrames = 20;
          shortcuts.map();
        }
        // F8 follows M and precedes hail, cargo, toggle and fleet commands.
        // Absent capability neither opens a panel nor acquires a delay.
        if (remainingFrames <= 0 && held.has(119) && openTextCommand?.()) remainingFrames = 100;
        if (remainingFrames <= 0 && held.has(72) && shortcuts?.hail) {
          remainingFrames = 20;
          shortcuts.hail();
        }
        if (remainingFrames <= 0 && held.has(67) && shortcuts) {
          remainingFrames = 20;
          shortcuts.cargo();
        }
        if (remainingFrames <= 0 && held.has(192) && shortcuts) {
          remainingFrames = 20;
          shortcuts.toggle();
        }
        if (remainingFrames <= 0 && fleet) {
          // Source branch order, independent of browser key event order.
          fleetKeyboardCommands.some((command, index) => {
            if (!held.has(MAIN_ROW_FIRST + index) && !held.has(NUMPAD_FIRST + index)) return false;
            if (!fleet(command)) return false;
            remainingFrames = 20;
            return true;
          });
        }
        // Control lives on a different original clip from the branches above
        // but tests and sets the same countdown. The order of the two clips
        // within one frame is not recovered, so Control is sampled last. A held
        // Control still steps once every twenty frames, and the delay is spent
        // even when there is nothing to select.
        if (remainingFrames <= 0 && held.has(17) && shortcuts?.cycle) {
          remainingFrames = 20;
          shortcuts.cycle();
        }
      }
      // Countdown follows all branches, including the frame setting20 or100.
      remainingFrames = Math.max(0, remainingFrames - 1);
    },
  });
}
