import { describe, expect, it } from 'vitest';
import published from '../public/game/module.json';
import { createGameStore } from '../shell/game-store';
import { RELEASED_MOVEMENT } from '../shell/input/flight-controls';
import { createTouchLayout } from '../shell/input/touch-layout';
import { GameContentSchema } from '../world/content-schema';

const content = GameContentSchema.parse(published);
function fixture() {
  const store = createGameStore(content, { read: async () => null, write: async () => {} });
  store.getState().startNewGame();
  const layout = createTouchLayout(store);
  const tap = (id: string): void => {
    const button = layout.buttons.find(candidate => candidate.id === id);
    if (button?.kind !== 'tap') throw new Error(`No tap button ${id}`);
    button.onTap();
  };
  return { store, layout, tap };
}

describe('touch layout', () => {
  it('holds movement as the touch source without touching keyboard holds', () => {
    const { store, layout } = fixture();
    store.getState().setHeld('keyboard', 'throttleUp', true);
    layout.dpad.onPress('up');
    layout.dpad.onPress('left');
    expect(store.getState().held.touch).toEqual({ ...RELEASED_MOVEMENT, throttleUp: true, turnLeft: true });
    layout.dpad.onRelease('up');
    layout.dpad.onRelease('left');
    layout.dpad.onPress('down');
    layout.dpad.onPress('right');
    expect(store.getState().held.touch).toEqual({ ...RELEASED_MOVEMENT, throttleDown: true, turnRight: true });
    expect(store.getState().held.keyboard.throttleUp).toBe(true);
  });

  it('binds the buttons to the same actions as C, E and Escape', () => {
    const { store, tap } = fixture();
    tap('interact');
    expect(store.getState().game!.travel.mode).toBe('manoeuvre');
    tap('cruise');
    expect(store.getState().game!.travel.mode).toBe('cruise');
    store.getState().select('anything');
    tap('clear-target');
    expect(store.getState().selectedId).toBeNull();
  });

  it('follows the session store after a new game starts', () => {
    const { store, layout } = fixture();
    store.getState().startNewGame();
    layout.dpad.onPress('up');
    expect(store.getState().held.touch.throttleUp).toBe(true);
  });
});
