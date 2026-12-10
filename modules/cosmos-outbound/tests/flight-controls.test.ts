import { describe, expect, it } from 'vitest';
import published from '../public/game/module.json';
import { deriveFlightControls, RELEASED_KEYS } from '../shell/input/flight-controls';
import { GameContentSchema } from '../world/content-schema';
import { createNewGame } from '../world/game-state';

const game = createNewGame(GameContentSchema.parse(published));

describe('held flight controls', () => {
  it('derives signed throttle and clockwise turns, with opposing keys cancelling', () => {
    expect(deriveFlightControls(game, { ...RELEASED_KEYS, KeyW: true, KeyA: true }, false, null)).toEqual({
      throttle: 1,
      turn: -1,
      targetHeading: null,
    });
    expect(deriveFlightControls(game, { ...RELEASED_KEYS, KeyS: true, KeyD: true }, false, null)).toEqual({
      throttle: -1,
      turn: 1,
      targetHeading: null,
    });
    expect(deriveFlightControls(game, { KeyW: true, KeyS: true, KeyA: true, KeyD: true }, false, null)).toEqual({
      throttle: 0,
      turn: 0,
      targetHeading: null,
    });
  });

  it('uses the scene cursor only in mouse steering mode and while no turn key is held', () => {
    const cursor = { x: game.ship.position.x + 100, y: game.ship.position.y };
    expect(deriveFlightControls(game, RELEASED_KEYS, true, cursor)).toEqual({
      throttle: 0,
      turn: 0,
      targetHeading: 90,
    });
    expect(deriveFlightControls(game, RELEASED_KEYS, false, cursor).targetHeading).toBeNull();
    expect(deriveFlightControls(game, RELEASED_KEYS, true, null).targetHeading).toBeNull();
    expect(deriveFlightControls(game, { ...RELEASED_KEYS, KeyA: true }, true, cursor)).toEqual({
      throttle: 0,
      turn: -1,
      targetHeading: null,
    });
    // Opposing turn keys cancel the turn but still override the mouse.
    expect(deriveFlightControls(game, { ...RELEASED_KEYS, KeyA: true, KeyD: true }, true, cursor)).toEqual({
      throttle: 0,
      turn: 0,
      targetHeading: null,
    });
  });
});
