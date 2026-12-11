import type { FlightControls } from '../../features/flight/flight';
import type { GameState } from '../../world/game-state';
import { headingTowards, type Position } from '../../world/geometry';

/** Held movement inputs, whichever device holds them. */
export type MovementInput = 'throttleUp' | 'throttleDown' | 'turnLeft' | 'turnRight';
export type HeldMovement = Readonly<Record<MovementInput, boolean>>;
export const RELEASED_MOVEMENT: HeldMovement = {
  throttleUp: false,
  throttleDown: false,
  turnLeft: false,
  turnRight: false,
};

/**
 * Keyboard and touch hold movement separately, so lifting a key never cancels
 * a hold on the screen and the other way round. An input counts as held when
 * either source holds it.
 */
export type InputSource = 'keyboard' | 'touch';
export type HeldInput = Readonly<Record<InputSource, HeldMovement>>;
export const RELEASED_INPUT: HeldInput = { keyboard: RELEASED_MOVEMENT, touch: RELEASED_MOVEMENT };

export function deriveFlightControls(
  game: GameState,
  held: HeldInput,
  mouseSteering: boolean,
  cursorWorld: Position | null
): FlightControls {
  const holds = (input: MovementInput): number => Number(held.keyboard[input] || held.touch[input]);
  // Holding either turn input overrides the mouse, even when left and right cancel out.
  const turnHeld = holds('turnLeft') + holds('turnRight') > 0;
  return {
    throttle: (holds('throttleUp') - holds('throttleDown')) as -1 | 0 | 1,
    turn: (holds('turnRight') - holds('turnLeft')) as -1 | 0 | 1,
    targetHeading: mouseSteering && cursorWorld && !turnHeld ? headingTowards(game.ship.position, cursorWorld) : null,
  };
}
