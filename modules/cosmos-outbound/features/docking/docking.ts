/** Docking enforces station range; undocking uses the authored stopped-ship exit. */
import type { GameContent } from '../../world/content-schema';
import { currentSystem, stationById } from '../../world/content-view';
import { atExit, type CommandResult, type GameState } from '../../world/game-state';
import { distance } from '../../world/geometry';

export function dock(state: GameState, selectedId: string | null, content: GameContent): CommandResult {
  if (state.travel.mode !== 'manoeuvre' && state.travel.mode !== 'cruise')
    return { ok: false, message: 'Docking is unavailable during this operation.' };
  const station = stationById(currentSystem(state, content), selectedId);
  if (!station) return { ok: false, message: 'Select a trading station in this system.' };
  if (distance(state.ship.position, station.position) > station.dockingRadius)
    return { ok: false, message: 'The station is out of docking range.' };
  return {
    ok: true,
    state: {
      ...state,
      ship: { ...state.ship, position: { ...station.position }, speed: 0, throttle: 0 },
      travel: { mode: 'docked', stationId: station.id },
    },
  };
}

export function undock(state: GameState, content: GameContent): CommandResult {
  if (state.travel.mode !== 'docked') return { ok: false, message: 'The ship is already in flight.' };
  const stationId = state.travel.stationId;
  const station = stationById(currentSystem(state, content), stationId)!;
  return { ok: true, state: atExit(state, station.exit) };
}
