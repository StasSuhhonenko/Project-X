import { describe, expect, it } from 'vitest';
import type { ArrivalFacts } from '@engine/features/production/production-rules';
import { nextRandomInteger } from '@engine/random/seeded-random';
import type { ArrivalPass } from '../features/production/arrival-pass';
import { settleFleetEvents } from '../features/production/fleet-events';
import pack from '../public/game/module.json';

type Ship = ArrivalFacts['fleet'][number];
type Want = readonly (readonly [bound: number, value: number | null])[];

/** Values a seed yields for a sequence of bounds, and the state afterwards. */
function drawsFrom(seed: number, bounds: readonly number[]) {
  let state = seed;
  const values = bounds.map(bound => {
    const draw = nextRandomInteger(state, bound);
    state = draw.state;
    return draw.value;
  });
  return { values, state };
}

/** Marks a 1-in-n roll that must miss: any value except 1. */
const MISS = -1;
/** First seed whose draws match the wanted values (null accepts any value). */
function scripted(want: Want): { seed: number; end: number } {
  for (let seed = 1; seed < 5_000_000; seed++) {
    const { values, state } = drawsFrom(
      seed,
      want.map(([bound]) => bound)
    );
    const ok = want.every(([, value], index) =>
      value === null ? true : value === MISS ? values[index] !== 1 : values[index] === value
    );
    if (ok) return { seed, end: state };
  }
  throw Error('No seed found for the scripted draws.');
}

function ship(overrides: Partial<Ship> = {}): Ship {
  return {
    shipId: 'owned-1',
    name: 'Kestrel',
    systemId: 1,
    missionId: null,
    maintenanceCost: 3,
    cargoCapacity: 40,
    ...overrides,
  };
}

function facts(overrides: Partial<ArrivalFacts> = {}): ArrivalFacts {
  return {
    originSystemId: 1,
    destinationSystemId: 2,
    durationDays: 4.7,
    advanceDays: 4,
    randomState: 1,
    oreYield: 0,
    resources: { latinum: 1000, deuranium: 0 },
    governments: [{ id: 2, name: 'Test Rival' }],
    playerGovernmentName: null,
    structures: [],
    systems: [1, 2, 12].map(systemId => ({
      systemId,
      name: 'System ' + systemId,
      populationBillions: 1,
      strength: 100,
      opposingGovernmentId: null,
      governmentId: 12,
      classificationId: null,
      entered: true,
    })),
    stations: [],
    completions: [],
    fleet: [ship()],
    governmentCensus: (overrides.systems ?? []).map(row => ({
      ...row,
      standing: overrides.standingAt?.find(entry => entry.systemId === row.systemId)?.value ?? null,
    })),
    standingAt: [],
    ...overrides,
  };
}

function pass(randomState: number, overrides: Partial<ArrivalPass> = {}): ArrivalPass {
  return {
    randomState,
    latinum: 0,
    maintenance: 0,
    oreYield: 0,
    effects: [],
    stations: [],
    completions: [],
    ...overrides,
  };
}

const messages = (result: ArrivalPass) =>
  result.effects.flatMap(effect => (effect.kind === 'notice' ? [effect.notice.message] : []));

describe('BM1 arrival fleet events', () => {
  it('leaves stored craft untouched and draws nothing', () => {
    const input = pass(77);
    expect(settleFleetEvents(facts({ fleet: [ship({ systemId: null, missionId: '1' })] }), input)).toBe(input);
  });

  it('accrues whole-day upkeep above 20 bars and defects at exactly 20', () => {
    const above = settleFleetEvents(facts({ resources: { latinum: 21 } }), pass(5));
    expect(above).toEqual({ ...pass(5), maintenance: 12 });

    const exact = settleFleetEvents(facts({ resources: { latinum: 20 } }), pass(5));
    expect(exact.randomState).toBe(5);
    expect(exact.maintenance).toBe(0);
    expect(exact.effects).toEqual([
      {
        kind: 'notice',
        notice: {
          code: 'fleet-defected',
          message: 'The Kestrel in the Earth system has defected due to lack of maintenance.',
        },
      },
      { kind: 'removeShip', shipId: 'owned-1' },
    ]);
  });

  it('charges nothing for a trip shorter than a day', () => {
    expect(settleFleetEvents(facts({ durationDays: 0.4, advanceDays: 0 }), pass(5)).maintenance).toBe(0);
  });

  it('lets an earlier trade profit keep a later ship from defecting', () => {
    // Trade roll hits, capacity draw 9, multiplier draw 0 (x1), any destination.
    const { seed } = scripted([
      [10, 1],
      [40, 9],
      [10, 0],
      [50, null],
    ]);
    const result = settleFleetEvents(
      facts({
        resources: { latinum: 15 },
        fleet: [ship({ missionId: '1' }), ship({ shipId: 'owned-2', name: 'Heron', maintenanceCost: 5 })],
      }),
      pass(seed)
    );
    // The first ship defects (15 bars), then earns 9; the second sees 24 bars.
    expect(messages(result)[0]).toBe('The Kestrel in the Earth system has defected due to lack of maintenance.');
    expect(messages(result).some(message => message.includes('Heron') && message.includes('defected'))).toBe(false);
    expect(result.maintenance).toBe(20);
  });

  it('skips the danger sequence for missing or nonnegative standing', () => {
    const missing = settleFleetEvents(facts(), pass(9));
    const neutral = settleFleetEvents(facts({ standingAt: [{ systemId: 1, value: 0 }] }), pass(9));
    expect(missing.randomState).toBe(9);
    expect(neutral.randomState).toBe(9);
  });

  it('draws danger in source order and reduces strength only with no station in the system', () => {
    const want: Want = [
      [10, 1],
      [10, 1],
      [20, null],
      [40, MISS],
    ];
    const { seed, end } = scripted(want);
    const loss = drawsFrom(seed, [10, 10, 20]).values[2]!;
    const hostile = facts({ standingAt: [{ systemId: 1, value: -5 }] });
    const result = settleFleetEvents(hostile, pass(seed));
    expect(messages(result)).toEqual([
      'The Kestrel in the Earth system was attacked and sustained minor damage.',
      'The Kestrel in the Earth system engaged and destroyed an enemy vessel there.',
    ]);
    expect(result.effects).toContainEqual({ kind: 'adjustStrength', systemId: 1, amount: -loss });
    expect(result.randomState).toBe(end);

    // A present station (even an unfinished site) means no strength draw.
    const guarded = settleFleetEvents(
      facts({
        standingAt: [{ systemId: 1, value: -5 }],
      }),
      pass(seed, {
        stations: [
          {
            rowRef: { kind: 'constructed', id: 'constructed-1' },
            systemId: 1,
            name: 'Site',
            destructionGroup: 'constructed:constructed-1',
          },
        ],
      })
    );
    expect(guarded.effects.some(effect => effect.kind === 'adjustStrength')).toBe(false);
    expect(guarded.randomState).toBe(drawsFrom(seed, [10, 10, 40]).state);
  });

  it('removes a ship destroyed by an enemy vessel', () => {
    const { seed } = scripted([
      [10, MISS],
      [10, MISS],
      [40, 1],
    ]);
    const result = settleFleetEvents(facts({ standingAt: [{ systemId: 1, value: -1 }] }), pass(seed));
    expect(messages(result)).toEqual(['The Kestrel in the Earth system was destroyed by an enemy vessel.']);
    expect(result.effects.at(-1)).toEqual({ kind: 'removeShip', shipId: 'owned-1' });
  });

  it('lets a defected trade ship return through its own mission roll, as the original does', () => {
    const { seed } = scripted([
      [10, 1],
      [40, null],
      [10, null],
      [50, 11],
    ]);
    const result = settleFleetEvents(
      facts({ resources: { latinum: 0 }, fleet: [ship({ missionId: '1' })] }),
      pass(seed)
    );
    expect(messages(result)[0]).toBe('The Kestrel in the Earth system has defected due to lack of maintenance.');
    expect(messages(result)[1]).toMatch(
      /^The Kestrel reports profit of \d+ bars of latinum from a trade mission to the .+ system\.$/
    );
    expect(result.effects.at(-1)).toEqual({ kind: 'relocateShip', shipId: 'owned-1', systemId: 12 });
    expect(result.effects.some(effect => effect.kind === 'removeShip')).toBe(false);
  });

  it('credits trade profit at once and moves to a supported destination', () => {
    const { seed, end } = scripted([
      [10, 1],
      [40, 7],
      [10, 2],
      [50, 1],
    ]);
    const result = settleFleetEvents(facts({ fleet: [ship({ missionId: '1' })] }), pass(seed));
    expect(result.effects).toContainEqual({ kind: 'adjustResource', resourceId: 'latinum', amount: 21 });
    expect(result.effects.at(-1)).toEqual({ kind: 'relocateShip', shipId: 'owned-1', systemId: 2 });
    expect(result.randomState).toBe(end);
  });

  it('advances the stream once for a zero-capacity trade hull and earns nothing', () => {
    const { seed } = scripted([[10, 1]]);
    const afterRoll = drawsFrom(seed, [10]).state;
    const result = settleFleetEvents(facts({ fleet: [ship({ missionId: '1', cargoCapacity: 0 })] }), pass(seed));
    expect(result.effects).toContainEqual({ kind: 'adjustResource', resourceId: 'latinum', amount: 0 });
    expect(result.randomState).toBe(drawsFrom(afterRoll, [1, 10, 50]).state);
  });

  it('reports an unsupported destination but keeps the ship where it was', () => {
    const { seed } = scripted([
      [10, 1],
      [50, 32],
    ]);
    const result = settleFleetEvents(facts({ fleet: [ship({ missionId: '2' })] }), pass(seed));
    expect(messages(result)).toHaveLength(1);
    expect(messages(result)[0]).toMatch(/^The Kestrel reports it is currently exploring the .+ system\.$/);
    expect(result.effects.some(effect => effect.kind === 'relocateShip' || effect.kind === 'removeShip')).toBe(false);
  });

  it('draws only the patrol roll when the patrol does not trigger', () => {
    const { seed, end } = scripted([[10, MISS]]);
    const result = settleFleetEvents(facts({ fleet: [ship({ missionId: '2' })] }), pass(seed));
    expect(result.effects).toEqual([]);
    expect(result.randomState).toBe(end);
  });

  it.each([
    [null, 4],
    [-1, 1],
    [100, 2],
  ])('initializes Patrol discovery from its own authored row with standing %s', (standing, classificationId) => {
    const { seed, end } = scripted([
      [10, 1],
      [50, 1],
    ]);
    const input = facts({ fleet: [ship({ missionId: '2' })] });
    const authored = pack.systems.find(row => row.id === 2)!;
    const result = settleFleetEvents(
      {
        ...input,
        systems: input.systems.map(row =>
          row.systemId === 2
            ? { ...row, entered: false, populationBillions: null, governmentId: 16, opposingGovernmentId: null }
            : row
        ),
        standingAt: standing === null ? [] : [{ systemId: 2, value: standing }],
      },
      pass(seed)
    );
    expect(result.effects.slice(0, 2)).toEqual([
      { kind: 'initializePopulation', systemId: 2 },
      {
        kind: 'assignGovernment',
        assignment: {
          systemId: 2,
          governmentId: authored.governmentId,
          opposingGovernmentId: authored.opposingGovernmentId,
          classificationId,
        },
      },
    ]);
    expect(result.effects.some(effect => effect.kind === 'setStrength')).toBe(false);
    expect(result.randomState).toBe(end);
  });

  it('initializes only once when two Patrol ships discover the same system', () => {
    const { seed, end } = scripted([
      [10, 1],
      [50, 1],
      [10, 1],
      [50, 1],
    ]);
    const input = facts({ fleet: [ship({ missionId: '2' }), ship({ shipId: 'owned-2', missionId: '2' })] });
    const result = settleFleetEvents(
      {
        ...input,
        systems: input.systems.map(row =>
          row.systemId === 2 ? { ...row, entered: false, populationBillions: null } : row
        ),
      },
      pass(seed)
    );
    expect(result.effects.filter(effect => effect.kind === 'initializePopulation')).toHaveLength(1);
    expect(result.effects.filter(effect => effect.kind === 'assignGovernment')).toHaveLength(1);
    expect(result.effects.filter(effect => effect.kind === 'relocateShip')).toHaveLength(2);
    expect(result.randomState).toBe(end);
  });

  it('classifies barren discovery after earlier strength writes without assigning the source comparison colour', () => {
    const { seed, end } = scripted([
      [10, 1],
      [50, 31],
    ]);
    const input = facts({ fleet: [ship({ missionId: '2' })] });
    const earlier: ArrivalPass['effects'] = [
      { kind: 'setStrength', systemId: 32, value: 1 },
      { kind: 'adjustStrength', systemId: 32, amount: -1 },
      { kind: 'adjustStrength', systemId: 2, amount: 100 },
    ];
    const result = settleFleetEvents(
      {
        ...input,
        systems: [{ ...input.systems[0]!, systemId: 32, entered: false, populationBillions: null }],
      },
      pass(seed, { effects: earlier })
    );
    expect(result.effects).toContainEqual({
      kind: 'assignGovernment',
      assignment: { systemId: 32, governmentId: null, opposingGovernmentId: null, classificationId: 6 },
    });
    expect(result.effects.filter(effect => effect.kind === 'setStrength' || effect.kind === 'adjustStrength')).toEqual(
      earlier
    );
    expect(result.randomState).toBe(end);
  });

  it('preserves already initialized zero population and government observations', () => {
    const { seed } = scripted([
      [10, 1],
      [50, 1],
    ]);
    const input = facts({ fleet: [ship({ missionId: '2' })] });
    const result = settleFleetEvents(
      {
        ...input,
        systems: input.systems.map(row => ({ ...row, populationBillions: 0, classificationId: 3 })),
      },
      pass(seed)
    );
    expect(
      result.effects.some(effect => effect.kind === 'initializePopulation' || effect.kind === 'assignGovernment')
    ).toBe(false);
  });

  it('never initializes a Trade destination', () => {
    const { seed, end } = scripted([
      [10, 1],
      [40, null],
      [10, null],
      [50, 1],
    ]);
    const input = facts({ fleet: [ship({ missionId: '1' })] });
    const result = settleFleetEvents(
      {
        ...input,
        systems: input.systems.map(row => ({ ...row, entered: false, populationBillions: null })),
      },
      pass(seed)
    );
    expect(
      result.effects.some(effect => effect.kind === 'initializePopulation' || effect.kind === 'assignGovernment')
    ).toBe(false);
    expect(result.randomState).toBe(end);
  });
});
