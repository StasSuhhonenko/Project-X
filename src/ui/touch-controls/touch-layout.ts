/**
 * The contract a game module uses to describe its on-screen touch controls.
 * The engine draws and tracks the controls; the module binds each one to its
 * own actions. Callbacks may change identity on every render: the overlay
 * always calls the latest press callback and the release captured at press.
 */
import type { DpadDirection } from '../../platform/touch/dpad-directions';

export type { DpadDirection };

/**
 * Where a button sits. `action` buttons form the large cluster in the
 * bottom-right corner, under the right thumb; `utility` buttons are a small row
 * along the top-right edge for occasional commands such as zoom.
 */
export type TouchSlot = 'action' | 'utility';

/** Active while a finger rests on it, like a held key. */
export interface TouchHoldControl {
  readonly kind: 'hold';
  /** Unique within the layout; also keeps a hold alive across re-renders. */
  readonly id: string;
  readonly label: string;
  readonly slot: TouchSlot;
  readonly onPress: () => void;
  readonly onRelease: () => void;
}

/** Fires once when a finger lands on it, like a key's first press. */
export interface TouchTapControl {
  readonly kind: 'tap';
  readonly id: string;
  readonly label: string;
  readonly slot: TouchSlot;
  readonly onTap: () => void;
}

export type TouchButton = TouchHoldControl | TouchTapControl;

/** The d-pad holds each direction like a key; diagonals hold two at once. */
export interface TouchDpad {
  readonly onPress: (direction: DpadDirection) => void;
  readonly onRelease: (direction: DpadDirection) => void;
}

/** A vertical bar beside the d-pad, such as the current throttle or speed. */
export interface TouchGauge {
  readonly label: string;
  /** Fill from 0 (empty) to 1 (full); values outside are clamped. */
  readonly value: number;
}

export interface TouchLayout {
  readonly dpad: TouchDpad;
  /** Listed in display order within each slot. */
  readonly buttons: readonly TouchButton[];
}
