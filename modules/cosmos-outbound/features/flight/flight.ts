/** Free flight owns throttle, turning and acceleration; timed travel ignores manual controls. */
import type { GameContent } from '../../world/content-schema';
import type { CommandResult, GameState } from '../../world/game-state';
import { headingDifference, moveAlongHeading, normalizeHeading } from '../../world/geometry';

/** Signed held inputs lower/raise throttle and turn left/right. Mouse headings
 * use clockwise degrees from negative Y; null disables mouse steering. */
export type FlightControls = Readonly<{ throttle: -1 | 0 | 1; turn: -1 | 0 | 1; targetHeading: number | null }>;
export const IDLE_CONTROLS: FlightControls = { throttle: 0, turn: 0, targetHeading: null };

function turnForTick(heading: number, controls: FlightControls, maxTurn: number): number {
  if (controls.turn !== 0) return controls.turn * maxTurn;
  if (controls.targetHeading === null) return 0;
  return Math.max(-maxTurn, Math.min(maxTurn, headingDifference(heading, controls.targetHeading)));
}

export function toggleCruise(state: GameState): CommandResult {
  if (state.travel.mode !== 'manoeuvre' && state.travel.mode !== 'cruise')
    return { ok: false, message: 'Cruise is unavailable during this operation.' };
  return { ok: true, state: { ...state, travel: { mode: state.travel.mode === 'cruise' ? 'manoeuvre' : 'cruise' } } };
}

export function advanceFlight(
  state: GameState,
  controls: FlightControls,
  content: GameContent,
  seconds: number
): GameState {
  if (state.travel.mode !== 'manoeuvre' && state.travel.mode !== 'cruise') return state;
  const throttle = Math.max(
    0,
    Math.min(1, state.ship.throttle + controls.throttle * content.ship.throttleRate * seconds)
  );
  const maxTurn = content.ship.turnRate * seconds;
  const turn = turnForTick(state.ship.heading, controls, maxTurn);
  const heading = normalizeHeading(state.ship.heading + turn);
  const targetSpeed =
    state.travel.mode === 'cruise' ? content.ship.cruiseSpeed : throttle * content.ship.manoeuvreSpeed;
  const acceleration =
    state.travel.mode === 'cruise' || state.ship.speed > content.ship.manoeuvreSpeed
      ? content.ship.cruiseAcceleration
      : content.ship.manoeuvreAcceleration;
  const speed =
    state.ship.speed +
    Math.max(-acceleration * seconds, Math.min(acceleration * seconds, targetSpeed - state.ship.speed));
  return {
    ...state,
    ship: { position: moveAlongHeading(state.ship.position, heading, speed * seconds), heading, speed, throttle },
  };
}
