import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ArrivalEffect, ArrivalFacts } from '@engine/features/production/production-rules';
import { ArrivalOutcomeSchema } from '@engine/features/production/production-rules';
import * as random from '@engine/random/seeded-random';
import { production } from '../features/production/production-rules';

type System = ArrivalFacts['systems'][number];
type Draw = readonly [bound: number, value: number];
const system = (overrides: Partial<System> = {}): System => ({
  systemId: 1,
  name: 'Planet',
  entered: true,
  populationBillions: 0,
  strength: 0,
  governmentId: null,
  opposingGovernmentId: null,
  classificationId: null,
  ...overrides,
});
const station = {
  rowRef: { kind: 'constructed' as const, id: 'constructed-1' },
  systemId: 1,
  name: 'Hidden pending site',
  destructionGroup: 'constructed:constructed-1',
};

function facts(overrides: Partial<ArrivalFacts> = {}): ArrivalFacts {
  return {
    originSystemId: 2,
    destinationSystemId: 1,
    durationDays: 148,
    advanceDays: 148,
    randomState: 100,
    oreYield: 0,
    resources: { latinum: 100, deuranium: 0 },
    systems: [system()],
    stations: [],
    completions: [],
    fleet: [],
    governmentCensus: (overrides.systems ?? [system()]).map(row => ({
      ...row,
      standing: overrides.standingAt?.find(entry => entry.systemId === row.systemId)?.value ?? null,
    })),
    standingAt: [],
    governments: Array.from({ length: 44 }, (_, i) => ({ id: i + 1, name: 'Government ' + (i + 1) })),
    playerGovernmentName: null,
    structures: Array.from({ length: 21 }, (_, i) => ({
      id: i + 70,
      constructionScale: i === 6 ? 1 : 10,
      populationChangeBillions: 1,
      planetStrengthChange: 20,
    })),
    ...overrides,
  };
}

/** Remaining slots must consume only their unconditional attack draw. */
function settle(input: ArrivalFacts, scripted: readonly Draw[]) {
  const pending = [...scripted];
  const spy = vi.spyOn(random, 'nextRandomInteger').mockImplementation((state, bound) => {
    const [expected, value] = pending.shift() ?? [20, 0];
    expect(bound).toBe(expected);
    return { state: state + 1, value };
  });
  const result = ArrivalOutcomeSchema.parse(production.settleArrival(input));
  expect(pending).toEqual([]);
  expect(result.randomState).toBe(input.randomState + spy.mock.calls.length);
  return result;
}
const notices = (effects: readonly ArrivalEffect[]) =>
  effects.flatMap(effect => (effect.kind === 'notice' ? [effect.notice] : []));
const emergence: readonly Draw[] = [
  [20, 0],
  [100, 1],
  [28, 0],
  [44, 15],
  [40, 6],
  [1000, 900],
  [1000, 800],
  [1000, 700],
  [1000, 600],
  [360, 359],
  [1000, 42],
];
afterEach(() => vi.restoreAllMocks());

describe('BM1 arrival government events', () => {
  it('quotes a typed player government name of any length in arrival notices', () => {
    const playerGovernmentName = 'N'.repeat(5000);
    const result = settle(
      facts({
        playerGovernmentName,
        systems: [system({ populationBillions: 2, strength: 100, opposingGovernmentId: 16 })],
      }),
      [[20, 1]]
    );
    expect(notices(result.effects)[0]!.message).toBe(
      'Reports coming in of an attack on Earth by the ' + playerGovernmentName + '.'
    );
  });

  it('keeps unentered population undefined and consumes all 55 attack draws', () => {
    const result = settle(facts({ systems: [system({ entered: false, populationBillions: null })] }), []);
    expect(result.randomState).toBe(155);
    expect(result.effects).toEqual([
      { kind: 'notice', notice: { code: 'arrival-end', message: 'No other events have occured.' } },
    ]);
  });

  it.each([5, 6, null])(
    'consumes emergence chance before classification %s or existing-owner exclusions',
    classificationId => {
      const result = settle(
        facts({ systems: [system({ classificationId, governmentId: classificationId === 5 ? null : 12 })] }),
        [
          [20, 0],
          [100, 1],
        ]
      );
      expect(result.effects.filter(effect => effect.kind !== 'notice')).toEqual([]);
    }
  );

  it.each([6, 3])('evacuates exhausted worlds while preserving classification %s', classificationId => {
    const result = settle(
      facts({
        systems: [system({ populationBillions: 1, governmentId: 12, opposingGovernmentId: 2, classificationId })],
      }),
      [
        [20, 0],
        [2, 1],
        [100, 0],
      ]
    );
    expect(result.effects).toContainEqual({ kind: 'adjustPopulation', systemId: 1, amount: -2 });
    expect(result.effects.some(effect => effect.kind === 'setPopulation')).toBe(classificationId !== 6);
    expect(notices(result.effects).some(notice => notice.code === 'planet-uninhabited')).toBe(classificationId !== 6);
    expect(
      result.effects.some(
        effect => effect.kind === 'assignGovernment' && effect.assignment.classificationId !== undefined
      )
    ).toBe(false);
  });

  it.each(['Typed empire', ''])(
    'generates one seven-draw site, substitutes player name %j and completes it on the same arrival',
    playerGovernmentName => {
      const result = settle(facts({ playerGovernmentName }), [...emergence, [200, 0]]);
      const generated = result.effects.find(effect => effect.kind === 'generateStation')!;
      expect(generated).toMatchObject({
        systemId: 1,
        ref: 'emergence-1',
        structureDefinitionId: 76,
        initialProgress: -100,
        positionOffset: { x: 100, y: 100 },
        rotationDegrees: 359,
        name: 'S-42',
      });
      expect(result.effects).toContainEqual({
        kind: 'completeStation',
        rowRef: { kind: 'generated', ref: 'emergence-1' },
        populationDelta: 1,
        strengthDelta: 20,
      });
      expect(notices(result.effects).map(notice => notice.message)).toContain(
        'The ' + playerGovernmentName + ' has declared war on the planet Earth.'
      );
      expect(result.effects.findIndex(effect => effect.kind === 'generateStation')).toBeLessThan(
        result.effects.findIndex(effect => effect.kind === 'completeStation')
      );
    }
  );

  it('consumes all seven draws for undefined station types without retrying', () => {
    const draws = emergence.map(([bound, value]) => [bound, bound === 40 ? 39 : value] as Draw);
    const result = settle(facts(), [...draws, [200, 0]]);
    expect(result.effects.some(effect => effect.kind === 'generateStation' || effect.kind === 'completeStation')).toBe(
      false
    );
  });

  it('collapses an immediately emerged government and removes its generated and existing rows without station notices', () => {
    const result = settle(facts({ stations: [station] }), [...emergence, [200, 1], [3, 0]]);
    expect(result.effects.filter(effect => effect.kind === 'destroyStation')).toEqual([
      { kind: 'destroyStation', rowRef: station.rowRef },
      { kind: 'destroyStation', rowRef: { kind: 'generated', ref: 'emergence-1' } },
    ]);
    expect(result.effects.some(effect => effect.kind === 'completeStation')).toBe(false);
    expect(notices(result.effects).map(notice => notice.message)).toContain(
      'The Government 17 has been destroyed by the 16 on the planet Earth.'
    );
    expect(notices(result.effects).some(notice => notice.code === 'station-attack-destruction')).toBe(false);
  });

  it.each([
    [0, null, 'The Government 44 has been destroyed by the 0 on the planet Earth.'],
    [0, 44, 'The Government 44 has been destroyed by the 44 on the planet Earth.'],
    [1, 16, 'The Government 44 has collapsed as poverty and disease decimated its population on Earth.'],
    [2, 16, 'The Government 44 leader has been assassinated on Earth, resulting the governments collapse.'],
  ] as const)('uses exact collapse text for variant %s and opponent %s', (variant, opponent, message) => {
    const result = settle(
      facts({
        systems: [system({ populationBillions: 4, strength: 5, governmentId: 44, opposingGovernmentId: opponent })],
      }),
      [
        [20, 0],
        [200, 1],
        [3, variant],
      ]
    );
    expect(notices(result.effects).map(notice => notice.message)).toContain(message);
  });

  it.each([null, 17])('earns under stale classification 3 with current government %s', governmentId => {
    const result = settle(
      facts({ systems: [system({ governmentId, populationBillions: 2, strength: 10, classificationId: 3 })] }),
      governmentId === 17
        ? [
            [20, 0],
            [200, 0],
            [30, 4],
          ]
        : [
            [20, 0],
            [30, 4],
          ]
    );
    expect(result.effects).toContainEqual({ kind: 'adjustResource', resourceId: 'latinum', amount: 24 * 2 * 148 });
  });

  it('does not earn under government 16 with another classification', () => {
    const result = settle(
      facts({ systems: [system({ governmentId: 16, classificationId: 4, populationBillions: 2, strength: 10 })] }),
      []
    );
    expect(result.effects.some(effect => effect.kind === 'adjustResource')).toBe(false);
  });

  it('floors sparse faction standing, declares multiple wars in faction order, and draws income on a zero-day trip', () => {
    const result = settle(
      facts({
        durationDays: 0.5,
        advanceDays: 0,
        systems: [
          system({ populationBillions: 2, strength: 10, classificationId: 3 }),
          system({ systemId: 2, entered: false, populationBillions: null, strength: null, governmentId: 1 }),
          system({ systemId: 3, entered: false, populationBillions: null, strength: null, governmentId: 1 }),
          system({ systemId: 4, entered: false, populationBillions: null, strength: null, governmentId: 2 }),
        ],
        standingAt: [
          { systemId: 2, value: -0.1 },
          { systemId: 4, value: -1 },
        ],
      }),
      [
        [20, 0],
        [30, 0],
        [100, 1],
        [100, 1],
      ]
    );
    expect(result.effects.filter(effect => effect.kind === 'assignGovernment')).toEqual([
      { kind: 'assignGovernment', assignment: { systemId: 1, opposingGovernmentId: 1 } },
      { kind: 'assignGovernment', assignment: { systemId: 1, opposingGovernmentId: 2 } },
    ]);
    expect(result.effects.some(effect => effect.kind === 'adjustResource')).toBe(false);
  });

  it.each([33, 47])('includes government-only slot %s in the faction standing mean', systemId => {
    const colony = system({ populationBillions: 1, strength: 10, governmentId: 16, classificationId: 3 });
    const result = settle(
      facts({
        systems: [colony],
        governmentCensus: [
          { ...colony, standing: null },
          { systemId, governmentId: 1, opposingGovernmentId: null, classificationId: null, standing: -1 },
        ],
        standingAt: [{ systemId, value: -1 }],
      }),
      [
        [20, 0],
        [30, 0],
        [100, 1],
      ]
    );
    expect(result.effects).toContainEqual({
      kind: 'assignGovernment',
      assignment: { systemId: 1, opposingGovernmentId: 1 },
    });
    expect(result.effects.some(effect => 'systemId' in effect && effect.systemId === systemId)).toBe(false);
  });

  it('uses additional current owners and earlier evacuation in the same faction mean', () => {
    const emptying = system({ populationBillions: 1, governmentId: 1 });
    const colony = system({ systemId: 2, populationBillions: 1, strength: 10, governmentId: 16, classificationId: 3 });
    const result = settle(
      facts({
        systems: [emptying, colony],
        governmentCensus: [
          { ...emptying, standing: 100 },
          { ...colony, standing: null },
          { systemId: 47, governmentId: 1, opposingGovernmentId: 3, classificationId: null, standing: -1 },
        ],
        standingAt: [
          { systemId: 1, value: 100 },
          { systemId: 47, value: -1 },
        ],
      }),
      [
        [20, 0],
        [2, 0],
        [100, 0],
        [20, 0],
        [30, 0],
        [100, 1],
      ]
    );
    expect(result.effects).toContainEqual({
      kind: 'assignGovernment',
      assignment: { systemId: 2, opposingGovernmentId: 1 },
    });
  });

  it('uses earlier-slot ownership changes when computing a later income slot mean', () => {
    const result = settle(
      facts({
        systems: [
          system({ populationBillions: 1, governmentId: 1, classificationId: 4 }),
          system({ systemId: 2, populationBillions: 1, strength: 20, governmentId: 16, classificationId: 3 }),
        ],
        standingAt: [{ systemId: 1, value: -100 }],
      }),
      [
        [20, 0],
        [2, 0],
        [100, 0],
        [20, 0],
        [30, 0],
      ]
    );
    expect(result.effects.filter(effect => effect.kind === 'assignGovernment')).toEqual([
      { kind: 'assignGovernment', assignment: { systemId: 1, governmentId: null, opposingGovernmentId: null } },
    ]);
  });

  it('uses the substituted table for existing attack notices including an empty player name', () => {
    const result = settle(
      facts({
        playerGovernmentName: '',
        systems: [system({ populationBillions: 2, strength: 10, governmentId: 12, opposingGovernmentId: 16 })],
      }),
      [[20, 1]]
    );
    expect(notices(result.effects)[0]?.message).toBe('Reports coming in of an attack on Earth by the .');
  });

  it('settles prepared completions before generated completions through the same ore replacement loop', () => {
    const result = settle(
      facts({
        stations: [station],
        completions: [
          {
            stationId: 'constructed-1',
            systemId: 1,
            structureId: 78,
            name: station.name,
            populationDelta: 0,
            strengthDelta: 5,
          },
        ],
      }),
      [...emergence, [200, 0], ...Array.from({ length: 54 }, () => [20, 0] as Draw), [5, 4]]
    );
    expect(result.effects.filter(effect => effect.kind === 'completeStation').map(effect => effect.rowRef)).toEqual([
      station.rowRef,
      { kind: 'generated', ref: 'emergence-1' },
    ]);
    expect(result.effects.filter(effect => effect.kind === 'setOreYield')).toEqual([
      { kind: 'setOreYield', tons: 4 },
      { kind: 'setOreYield', tons: 0 },
    ]);
    expect(result.effects.some(effect => effect.kind === 'adjustResource' && effect.resourceId === 'deuranium')).toBe(
      false
    );
  });

  it('does not count generated completion population retroactively for planet income', () => {
    const result = settle(facts({ systems: [system({ classificationId: 3 })] }), [...emergence, [200, 0], [30, 0]]);
    expect(result.effects).toContainEqual({ kind: 'adjustResource', resourceId: 'latinum', amount: 20 * 2 * 148 });
    expect(result.effects).toContainEqual({
      kind: 'completeStation',
      rowRef: { kind: 'generated', ref: 'emergence-1' },
      populationDelta: 1,
      strengthDelta: 20,
    });
  });

  it('includes an unfinished same-pass generated site in the fleet danger census', () => {
    const pending = emergence.map(([bound, value]) => [bound, bound === 40 ? 0 : value] as Draw);
    const result = settle(
      facts({
        standingAt: [{ systemId: 1, value: -10 }],
        fleet: [
          { shipId: 'owned-1', name: 'Guard', systemId: 1, missionId: null, maintenanceCost: 1, cargoCapacity: 10 },
        ],
      }),
      [...pending, [200, 0], ...Array.from({ length: 54 }, () => [20, 0] as Draw), [10, 0], [10, 1], [40, 0]]
    );
    expect(result.effects.some(effect => effect.kind === 'completeStation' || effect.kind === 'adjustStrength')).toBe(
      false
    );
    expect(result.effects).toContainEqual({
      kind: 'generateStation',
      systemId: 1,
      ref: 'emergence-1',
      structureDefinitionId: 70,
      initialProgress: -1000,
      positionOffset: { x: 100, y: 100 },
      rotationDegrees: 359,
      name: 'S-42',
    });
  });
});
