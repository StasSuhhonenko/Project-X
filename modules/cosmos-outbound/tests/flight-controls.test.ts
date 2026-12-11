import { describe, expect, it } from 'vitest';
import published from '../public/game/module.json';
import {
  deriveFlightControls,
  RELEASED_INPUT,
  RELEASED_MOVEMENT,
  type HeldMovement,
} from '../shell/input/flight-controls';
import { GameContentSchema } from '../world/content-schema';
import { createNewGame } from '../world/game-state';

const game = createNewGame(GameContentSchema.parse(published));
const keyboard = (held: Partial<HeldMovement>) => ({ ...RELEASED_INPUT, keyboard: { ...RELEASED_MOVEMENT, ...held } });

describe('held flight controls', () => {
  it('derives signed throttle and clockwise turns, with opposing inputs cancelling', () => {
    expect(deriveFlightControls(game, keyboard({ throttleUp: true, turnLeft: true }), false, null)).toEqual({
      throttle: 1,
      turn: -1,
      targetHeading: null,
    });
    expect(deriveFlightControls(game, keyboard({ throttleDown: true, turnRight: true }), false, null)).toEqual({
      throttle: -1,
      turn: 1,
      targetHeading: null,
    });
    const everything = { throttleUp: true, throttleDown: true, turnLeft: true, turnRight: true };
    expect(deriveFlightControls(game, keyboard(everything), false, null)).toEqual({
      throttle: 0,
      turn: 0,
      targetHeading: null,
    });
  });

  it('counts an input held by either source, so keyboard and touch can share it', () => {
    const touch = { ...RELEASED_INPUT, touch: { ...RELEASED_MOVEMENT, throttleUp: true, turnRight: true } };
    expect(deriveFlightControls(game, touch, false, null)).toEqual({ throttle: 1, turn: 1, targetHeading: null });
    const both = { keyboard: { ...RELEASED_MOVEMENT, throttleUp: true }, touch: touch.touch };
    expect(deriveFlightControls(game, both, false, null)).toEqual({ throttle: 1, turn: 1, targetHeading: null });
    const opposed = { keyboard: { ...RELEASED_MOVEMENT, turnLeft: true }, touch: touch.touch };
    expect(deriveFlightControls(game, opposed, false, null).turn).toBe(0);
  });

  it('uses the scene cursor only in mouse steering mode and while no turn input is held', () => {
    const cursor = { x: game.ship.position.x + 100, y: game.ship.position.y };
    expect(deriveFlightControls(game, RELEASED_INPUT, true, cursor)).toEqual({
      throttle: 0,
      turn: 0,
      targetHeading: 90,
    });
    expect(deriveFlightControls(game, RELEASED_INPUT, false, cursor).targetHeading).toBeNull();
    expect(deriveFlightControls(game, RELEASED_INPUT, true, null).targetHeading).toBeNull();
    expect(deriveFlightControls(game, keyboard({ turnLeft: true }), true, cursor)).toEqual({
      throttle: 0,
      turn: -1,
      targetHeading: null,
    });
    // Opposing turn inputs cancel the turn but still override the mouse.
    expect(deriveFlightControls(game, keyboard({ turnLeft: true, turnRight: true }), true, cursor)).toEqual({
      throttle: 0,
      turn: 0,
      targetHeading: null,
    });
    const touchTurn = { ...RELEASED_INPUT, touch: { ...RELEASED_MOVEMENT, turnRight: true } };
    expect(deriveFlightControls(game, touchTurn, true, cursor).targetHeading).toBeNull();
  });
});
