/**
 * Cosmos Outbound's on-screen controls for touch-first devices. The d-pad holds
 * the same movement inputs as W, S, A and D; the buttons match C, E and Escape.
 * Mouse steering has no touch control because there is no cursor to follow.
 */
import { useMemo } from 'react';
import { TouchControls } from '@engine/ui/touch-controls/touch-controls';
import type { DpadDirection, TouchLayout } from '@engine/ui/touch-controls/touch-layout';
import { useGameSelector, useGameStore } from '../game-context';
import type { GameStore } from '../game-store';
import type { MovementInput } from './flight-controls';

const DPAD_INPUTS: Readonly<Record<DpadDirection, MovementInput>> = {
  up: 'throttleUp',
  down: 'throttleDown',
  left: 'turnLeft',
  right: 'turnRight',
};

/** Actions are read at activation so they follow a session reset. */
export function createTouchLayout(store: GameStore): TouchLayout {
  return {
    dpad: {
      onPress: direction => store.getState().setHeld('touch', DPAD_INPUTS[direction], true),
      onRelease: direction => store.getState().setHeld('touch', DPAD_INPUTS[direction], false),
    },
    buttons: [
      { kind: 'tap', id: 'cruise', label: 'Cruise', slot: 'action', onTap: () => store.getState().toggleCruise() },
      { kind: 'tap', id: 'interact', label: 'Dock / Engage', slot: 'action', onTap: () => store.getState().interact() },
      {
        kind: 'tap',
        id: 'clear-target',
        label: 'Clear target',
        slot: 'action',
        onTap: () => store.getState().clearSelection(),
      },
    ],
  };
}

/** Shown only in free flight; docking and timed travel take the controls away. */
export function GameTouchControls() {
  const store = useGameStore();
  const layout = useMemo(() => createTouchLayout(store), [store]);
  const flying = useGameSelector(
    state => state.game?.travel.mode === 'manoeuvre' || state.game?.travel.mode === 'cruise'
  );
  const throttle = useGameSelector(state => state.game?.ship.throttle ?? 0);
  const gauge = useMemo(() => ({ label: 'Throttle', value: throttle }), [throttle]);
  return <TouchControls layout={layout} visible={flying} gauge={gauge} />;
}
