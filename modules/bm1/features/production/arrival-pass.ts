import type { ArrivalEffect, ArrivalFacts, ArrivalStationRef } from '@engine/features/production/production-rules';

export type ArrivalStation = Readonly<Omit<ArrivalFacts['stations'][number], 'rowRef'> & { rowRef: ArrivalStationRef }>;
export type ArrivalCompletion = Readonly<
  Omit<ArrivalFacts['completions'][number], 'stationId'> & {
    rowRef: Exclude<ArrivalStationRef, { kind: 'authored' }>;
  }
>;

/** One trip's working station census, ready sites and carried income in tons and bars. */
export interface ArrivalPass {
  readonly randomState: number;
  readonly latinum: number;
  readonly maintenance: number;
  readonly oreYield: number;
  readonly effects: readonly ArrivalEffect[];
  readonly stations: readonly ArrivalStation[];
  readonly completions: readonly ArrivalCompletion[];
}

export function sameStationRef(left: ArrivalStationRef, right: ArrivalStationRef): boolean {
  if (left.kind === 'generated') return right.kind === 'generated' && left.ref === right.ref;
  return right.kind === left.kind && left.id === right.id;
}
