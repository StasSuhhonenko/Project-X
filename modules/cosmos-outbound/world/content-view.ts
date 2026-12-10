import type { GameContent, SystemContent } from './content-schema';
import { railStationPosition, type Position } from './geometry';

/** Content validation and save restore guarantee that the current system id
 * exists. Commands preserve that invariant, so internal callers need no fallback. */
export function currentSystem(state: Readonly<{ systemId: string }>, content: GameContent): SystemContent {
  return content.systems.find(system => system.id === state.systemId)!;
}

/** Selection may name another kind of object; callers refuse an absent station. */
export function stationById(
  system: SystemContent,
  stationId: string | null
): SystemContent['stations'][number] | undefined {
  return system.stations.find(station => station.id === stationId);
}

export type SelectableObject = Readonly<{
  id: string;
  name: string;
  kind: 'station' | 'rail-station' | 'port';
  position: Position;
}>;

/** Every object the player can select in a system, with its player-facing name. */
export function selectableObjects(system: SystemContent): readonly SelectableObject[] {
  return [
    ...system.stations.map(station => ({
      id: station.id,
      name: station.name,
      kind: 'station' as const,
      position: station.position,
    })),
    ...system.rails.flatMap(rail =>
      rail.stationIds.map((id, index) => ({
        id,
        name: `${rail.name} · station ${index + 1}`,
        kind: 'rail-station' as const,
        position: railStationPosition(rail, index),
      }))
    ),
    { id: system.port.id, name: system.port.name, kind: 'port' as const, position: system.port.position },
  ];
}
