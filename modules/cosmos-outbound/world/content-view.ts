import type { GameContent, SystemContent } from './content-schema';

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
