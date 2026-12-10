/** The calendar uses travel-mode rates; approaches, docking and port transit use manoeuvre time. */
import type { GameContent } from '../../world/content-schema';
import type { GameState } from '../../world/game-state';

/** True speed is world speed × speedScale; true distance additionally uses
 * clockRate, so displayed distance agrees with speed × elapsed game time. */
export function travelScale(state: GameState, content: GameContent): GameContent['travelModes']['manoeuvre'] {
  if (state.travel.mode === 'rail') return content.travelModes.rail;
  if (state.travel.mode === 'cruise') return content.travelModes.cruise;
  return content.travelModes.manoeuvre;
}

export function advanceClock(state: GameState, seconds: number, clockRate: number): GameState {
  return { ...state, gameTimeSeconds: state.gameTimeSeconds + seconds * clockRate };
}
