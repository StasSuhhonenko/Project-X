/** Save boundaries validate the format and loaded-content references before publishing a state. */
import { z } from 'zod';
import { MODULE_ID, type GameContent } from '../../world/content-schema';
import { GameStateSchema, type GameState } from '../../world/game-state';

export const SaveSchema = z
  .object({ moduleId: z.literal(MODULE_ID), saveFormat: z.literal(1), state: GameStateSchema })
  .strict()
  .readonly();

/** Content joins are checked at the save boundary, never on every tick. */
function validateState(state: GameState, content: GameContent): GameState {
  const system = content.systems.find(item => item.id === state.systemId);
  if (!system) throw new Error('The saved system does not exist.');
  if (state.cargo > content.ship.cargoCapacity) throw new Error('The saved cargo exceeds capacity.');
  if (state.ship.speed > content.ship.railSpeed) throw new Error('The saved speed exceeds the ship limit.');
  const travel = state.travel;
  if (travel.mode === 'docked' && !system.stations.some(item => item.id === travel.stationId))
    throw new Error('The saved station does not belong to this system.');
  if (travel.mode === 'port-transit') {
    if (system.port.id !== travel.portId || travel.elapsedSeconds >= content.portTransitSeconds)
      throw new Error('The saved port transit is invalid.');
  }
  if (travel.mode === 'rail' || travel.mode === 'rail-approach') {
    const rail = system.rails.find(item => item.id === travel.railId);
    if (!rail) throw new Error('The saved rail does not belong to this system.');
    if (
      travel.mode === 'rail-approach' &&
      (travel.elapsedSeconds >= content.railLaunchSeconds ||
        travel.stationIndex + travel.direction < 0 ||
        travel.stationIndex + travel.direction >= rail.stationIds.length)
    ) {
      throw new Error('The saved rail approach is invalid.');
    }
  }
  return state;
}

export function captureSave(state: GameState, content: GameContent): z.infer<typeof SaveSchema> {
  return { moduleId: MODULE_ID, saveFormat: 1, state: validateState(GameStateSchema.parse(state), content) };
}

export function restoreSave(input: unknown, content: GameContent): GameState {
  return validateState(SaveSchema.parse(input).state, content);
}
