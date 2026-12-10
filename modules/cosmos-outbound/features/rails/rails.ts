/** Rail engagement checks range and heading; autopilot owns motion until the far-end catch. */
import type { GameContent } from '../../world/content-schema';
import { currentSystem } from '../../world/content-view';
import type { CommandResult, GameState } from '../../world/game-state';
import {
  distance,
  headingDifference,
  headingTowards,
  inFront,
  interpolatePosition,
  normalizeHeading,
  railStationPosition,
} from '../../world/geometry';

export function engageRail(state: GameState, selectedId: string | null, content: GameContent): CommandResult {
  if (!selectedId) return { ok: false, message: 'Select a rail station first.' };
  if (state.travel.mode !== 'manoeuvre' && state.travel.mode !== 'cruise')
    return { ok: false, message: 'Finish the current operation before engaging a rail.' };
  const rail = currentSystem(state, content).rails.find(item => item.stationIds.includes(selectedId));
  if (!rail) return { ok: false, message: 'Select a rail station in this system.' };
  const index = rail.stationIds.indexOf(selectedId);
  const position = railStationPosition(rail, index);
  if (distance(state.ship.position, position) > content.railEngageRadius)
    return { ok: false, message: 'The rail station is out of engage range.' };
  if (!inFront(state.ship.position, state.ship.heading, position))
    return { ok: false, message: 'The rail station is behind the ship.' };
  const direction = ([1, -1] as const).find(candidate => {
    const next = index + candidate;
    return (
      next >= 0 &&
      next < rail.stationIds.length &&
      inFront(position, state.ship.heading, railStationPosition(rail, next))
    );
  });
  if (!direction) return { ok: false, message: 'No rail direction lies ahead of the ship.' };
  return {
    ok: true,
    state: {
      ...state,
      travel: {
        mode: 'rail-approach',
        railId: rail.id,
        stationIndex: index,
        direction,
        elapsedSeconds: 0,
        originPosition: { ...state.ship.position },
        originHeading: state.ship.heading,
      },
    },
  };
}

export function advanceRails(state: GameState, content: GameContent, seconds: number): GameState {
  const travel = state.travel;
  if (travel.mode !== 'rail-approach' && travel.mode !== 'rail') return state;
  const rail = currentSystem(state, content).rails.find(item => item.id === travel.railId)!;
  const end = travel.direction === 1 ? rail.end : rail.start;
  const heading = headingTowards(travel.direction === 1 ? rail.start : rail.end, end);
  if (travel.mode === 'rail-approach') {
    const elapsedSeconds = Math.min(content.railLaunchSeconds, travel.elapsedSeconds + seconds);
    const launched = elapsedSeconds >= content.railLaunchSeconds - 1e-9;
    const fraction = launched ? 1 : elapsedSeconds / content.railLaunchSeconds;
    const position = interpolatePosition(
      travel.originPosition,
      railStationPosition(rail, travel.stationIndex),
      fraction
    );
    return {
      ...state,
      ship: {
        ...state.ship,
        position,
        heading: normalizeHeading(travel.originHeading + headingDifference(travel.originHeading, heading) * fraction),
        speed: launched ? content.ship.railSpeed : distance(state.ship.position, position) / seconds,
      },
      travel: launched ? { mode: 'rail', railId: rail.id, direction: travel.direction } : { ...travel, elapsedSeconds },
    };
  }
  const remaining = distance(state.ship.position, end);
  const caught = remaining <= content.ship.railSpeed * seconds + 1e-7;
  return {
    ...state,
    ship: {
      ...state.ship,
      position: caught
        ? { ...end }
        : interpolatePosition(state.ship.position, end, (content.ship.railSpeed * seconds) / remaining),
      heading,
      speed: caught ? content.ship.cruiseSpeed : content.ship.railSpeed,
    },
    travel: caught ? { mode: 'cruise' } : travel,
  };
}
