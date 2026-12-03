import type { ArrivalEffect, ArrivalFacts } from '@engine/features/production/production-rules';

/** One trip's carried ore yield and unsettled latinum, in tons and bars. */
export interface ArrivalPass {
  readonly randomState: number;
  readonly latinum: number;
  readonly maintenance: number;
  readonly oreYield: number;
  readonly effects: readonly ArrivalEffect[];
}

/** Authored aliases share a destruction group. Later phases see the whole group gone. */
export function destroyedStationGroups(facts: ArrivalFacts, effects: readonly ArrivalEffect[]): ReadonlySet<string> {
  return new Set(
    effects.flatMap(effect => {
      if (effect.kind !== 'destroyStation') return [];
      const station = facts.stations.find(
        row => row.rowRef.kind === effect.rowRef.kind && row.rowRef.id === effect.rowRef.id
      );
      return station ? [station.destructionGroup] : [];
    })
  );
}
