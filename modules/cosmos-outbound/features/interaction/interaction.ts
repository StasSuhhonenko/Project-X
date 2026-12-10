import type { GameContent } from '../../world/content-schema';
import { currentSystem, stationById } from '../../world/content-view';
import type { CommandResult, GameState } from '../../world/game-state';
import { enterChordPort } from '../chord-port/chord-port';
import { dock, undock } from '../docking/docking';
import { engageRail } from '../rails/rails';

export function interact(state: GameState, selectedId: string | null, content: GameContent): CommandResult {
  if (state.travel.mode === 'docked') return undock(state, content);
  if (!selectedId) return { ok: false, message: 'Select a station or port first.' };
  const system = currentSystem(state, content);
  if (system.rails.some(rail => rail.stationIds.includes(selectedId))) return engageRail(state, selectedId, content);
  if (stationById(system, selectedId)) return dock(state, selectedId, content);
  if (system.port.id === selectedId) return enterChordPort(state, selectedId, content);
  return { ok: false, message: 'Select a station or port in this system.' };
}
