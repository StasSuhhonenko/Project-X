import type { FlightControls } from '../../features/flight/flight';
import type { GameState } from '../../world/game-state';
import { headingTowards, type Position } from '../../world/geometry';

export type MovementKey = 'KeyW' | 'KeyS' | 'KeyA' | 'KeyD';
export type HeldKeys = Readonly<Record<MovementKey, boolean>>;
export const RELEASED_KEYS: HeldKeys = { KeyW: false, KeyS: false, KeyA: false, KeyD: false };

export function deriveFlightControls(
  game: GameState,
  heldKeys: HeldKeys,
  mouseSteering: boolean,
  cursorWorld: Position | null
): FlightControls {
  // Holding either turn key overrides the mouse, even when A and D cancel out.
  const turnKeyHeld = heldKeys.KeyA || heldKeys.KeyD;
  return {
    throttle: (Number(heldKeys.KeyW) - Number(heldKeys.KeyS)) as -1 | 0 | 1,
    turn: (Number(heldKeys.KeyD) - Number(heldKeys.KeyA)) as -1 | 0 | 1,
    targetHeading:
      mouseSteering && cursorWorld && !turnKeyHeld ? headingTowards(game.ship.position, cursorWorld) : null,
  };
}
