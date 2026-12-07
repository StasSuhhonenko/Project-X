/**
 * Test-only S9 fixture: the seeded Independent Danube Runabout with a fixed
 * Medical Supplies offer, authored onto the Earth Officer start.
 *
 * The shipped Earth Officer start no longer spawns it (removed 2026-11-14; the
 * source Earth start meets only the recovered visit population). Many player
 * weapon, commerce, replay and save suites were written against this one fixed,
 * reproducible target, so they author it here explicitly. The module rule
 * `earth-runabout` (rules.ts) still owns its four-draw `createship()` shape;
 * seed 165 places it in view and is not Flash RNG parity.
 */

/** The former shipped spawn, preserved verbatim for the fixture suites. */
export const SEEDED_RUNABOUT_SPAWN = {
  shipDefinitionId: 7,
  governmentId: 12,
  encounterId: 'earth-runabout',
  seed: 165,
  tradeOffer: {
    goodsId: 'medical-supplies',
    label: 'Medical Supplies',
    stockTons: 8,
    pricePerTon: 3,
    currencyId: 'latinum',
  },
};

type SeededSpawn = typeof SEEDED_RUNABOUT_SPAWN;
/** Untyped (parsed) input stays untyped; typed JSON imports gain `npcSpawn`. */
type WithSeededRunabout<T> = 0 extends 1 & T
  ? T
  : T extends { readonly starts: readonly (infer Start)[] }
    ? Omit<T, 'starts'> & { starts: Array<Start & { npcSpawn?: SeededSpawn }> }
    : never;

/**
 * Returns a deep copy of a BM1 module definition whose `startId` start authors
 * the seeded Runabout. Other starts are unchanged; the input is not mutated.
 */
export function withSeededRunabout<T extends { readonly starts: readonly { readonly id: string }[] }>(
  definition: T,
  startId = 'earth-officer'
): WithSeededRunabout<T> {
  const copy = structuredClone(definition) as unknown as { starts: Array<{ id: string; npcSpawn?: SeededSpawn }> };
  const start = copy.starts.find(candidate => candidate.id === startId);
  if (!start) throw new Error(`Unknown BM1 start ${startId}.`);
  start.npcSpawn = structuredClone(SEEDED_RUNABOUT_SPAWN);
  return copy as unknown as WithSeededRunabout<T>;
}
