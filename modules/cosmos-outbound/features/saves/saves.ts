/** Save boundaries validate the format, module version and docked state before publishing a game. */
import { z } from 'zod';
import { MODULE_ID, type GameContent } from '../../world/content-schema';
import { GameStateSchema, type GameState } from '../../world/game-state';

export const SaveSchema = z
  .object({
    moduleId: z.literal(MODULE_ID),
    // Content geometry and rules can change between versions while ids stay
    // the same, so a save restores only under the exact version that wrote it.
    moduleVersion: z.string().min(1),
    saveFormat: z.literal(1),
    state: GameStateSchema,
  })
  .strict()
  .readonly();

/**
 * The player saves only while docked, so a valid save is always a stopped ship
 * resting at a station of its own system. Checking that one exact pose rejects
 * every impossible travel state instead of re-validating each flight mode.
 */
function validateState(state: GameState, content: GameContent): GameState {
  const system = content.systems.find(item => item.id === state.systemId);
  if (!system) throw new Error('The saved system does not exist.');
  if (state.cargo > content.ship.cargoCapacity) throw new Error('The saved cargo exceeds capacity.');
  const travel = state.travel;
  if (travel.mode !== 'docked') throw new Error('Games are saved only while docked.');
  const station = system.stations.find(item => item.id === travel.stationId);
  if (!station) throw new Error('The saved station does not belong to this system.');
  const resting =
    state.ship.position.x === station.position.x &&
    state.ship.position.y === station.position.y &&
    state.ship.speed === 0 &&
    state.ship.throttle === 0;
  if (!resting) throw new Error('The saved ship is not resting at its station.');
  return state;
}

export function captureSave(state: GameState, content: GameContent): z.infer<typeof SaveSchema> {
  return {
    moduleId: MODULE_ID,
    moduleVersion: content.version,
    saveFormat: 1,
    state: validateState(GameStateSchema.parse(state), content),
  };
}

export function restoreSave(input: unknown, content: GameContent): GameState {
  const save = SaveSchema.parse(input);
  if (save.moduleVersion !== content.version)
    throw new Error(`This save belongs to version ${save.moduleVersion}; this build runs ${content.version}.`);
  return validateState(save.state, content);
}
