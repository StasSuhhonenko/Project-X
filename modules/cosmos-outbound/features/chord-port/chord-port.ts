/** Nearby chord ports hold the ship for transit, then release it stopped at the paired exit. */
import type { GameContent } from '../../world/content-schema';
import { currentSystem } from '../../world/content-view';
import { atExit, type CommandResult, type GameState } from '../../world/game-state';
import { distance } from '../../world/geometry';

export function enterChordPort(state: GameState, selectedId: string | null, content: GameContent): CommandResult {
  if (state.travel.mode !== 'manoeuvre' && state.travel.mode !== 'cruise')
    return { ok: false, message: 'The chord port is unavailable during this operation.' };
  const port = currentSystem(state, content).port;
  if (port.id !== selectedId) return { ok: false, message: 'Select the chord port in this system.' };
  if (distance(state.ship.position, port.position) > port.interactionRadius)
    return { ok: false, message: 'The chord port is out of transit range.' };
  return {
    ok: true,
    state: {
      ...state,
      ship: { ...state.ship, speed: 0 },
      travel: { mode: 'port-transit', portId: port.id, elapsedSeconds: 0 },
    },
  };
}

export function advancePortTransit(state: GameState, content: GameContent, seconds: number): GameState {
  if (state.travel.mode !== 'port-transit') return state;
  const elapsedSeconds = state.travel.elapsedSeconds + seconds;
  if (elapsedSeconds < content.portTransitSeconds - 1e-9)
    return { ...state, travel: { ...state.travel, elapsedSeconds } };
  const port = currentSystem(state, content).port;
  const destination = content.systems.find(system => system.port.id === port.pairedPortId)!;
  return atExit({ ...state, systemId: destination.id }, destination.port.exit);
}
