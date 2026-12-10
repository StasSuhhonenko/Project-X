import { advancePortTransit } from '../features/chord-port/chord-port';
import { advanceClock, travelScale } from '../features/clock/clock';
import { advanceFlight, type FlightControls } from '../features/flight/flight';
import { advanceRails } from '../features/rails/rails';
import type { GameContent } from './content-schema';
import type { GameState } from './game-state';

export const TICK_SECONDS = 1 / 60;

/** Flight, rail approach/ride/catch, port arrival, then calendar. Each phase
 * owns disjoint modes; the clock uses the mode at tick start, including catches.
 * Commands occur between ticks, so newly engaged travel starts next tick. */
export function advanceGame(state: GameState, controls: FlightControls, content: GameContent): GameState {
  const clockRate = travelScale(state, content).clockRate;
  const flight = advanceFlight(state, controls, content, TICK_SECONDS);
  // A catch enters cruise after free flight has run, preventing a second move this tick.
  const rails = advanceRails(flight, content, TICK_SECONDS);
  // An arrival likewise cannot fly until the following tick.
  const transit = advancePortTransit(rails, content, TICK_SECONDS);
  return advanceClock(transit, TICK_SECONDS, clockRate);
}
