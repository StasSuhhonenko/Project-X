import { describe, expect, it } from 'vitest';
import {
  ArrivalOutcomeSchema,
  type ArrivalEffect,
  type ArrivalFacts,
} from '@engine/features/production/production-rules';
import { nextRandomInteger } from '@engine/random/seeded-random';
import { constructionDestinationNames } from '../features/construction/construction-rules';
import { settlePlanetEvents } from '../features/production/planet-events';
import { production } from '../features/production/production-rules';
import pack from '../public/game/module.json';

type System = ArrivalFacts['systems'][number];
type Station = ArrivalFacts['stations'][number];

function facts(overrides: Partial<ArrivalFacts> = {}): ArrivalFacts {
  return {
    originSystemId: 1,
    destinationSystemId: 12,
    randomState: 1000,
    durationDays: 2.75,
    advanceDays: 2,
    oreYield: 0,
    resources: { latinum: 100, deuranium: 0 },
    governments: [{ id: 2, name: 'Test Rival' }],
    playerGovernmentName: null,
    structures: [],
    systems: [],
    stations: [],
    completions: [],
    fleet: [],
    governmentCensus: (overrides.systems ?? []).map(row => ({
      ...row,
      standing: overrides.standingAt?.find(entry => entry.systemId === row.systemId)?.value ?? null,
    })),
    standingAt: [],
    ...overrides,
  };
}

function system(overrides: Partial<System> = {}): System {
  return {
    systemId: 1,
    name: 'Test Planet',
    populationBillions: 4.5,
    strength: 10,
    governmentId: 12,
    opposingGovernmentId: 2,
    classificationId: null,
    entered: true,
    ...overrides,
  };
}

function planetPass(input: ArrivalFacts) {
  return settlePlanetEvents(input, {
    randomState: input.randomState,
    latinum: 0,
    maintenance: 0,
    oreYield: input.oreYield,
    effects: [],
    stations: input.stations,
    completions: input.completions.map(({ stationId, ...row }) => ({
      ...row,
      rowRef: { kind: 'constructed', id: stationId },
    })),
  });
}

function afterAttackChecks(seed: number, slots: number) {
  return Array.from({ length: slots }).reduce<number>(state => nextRandomInteger(state, 20).state, seed);
}

function seedForAttack(matches: (afterAttack: number) => boolean) {
  // These scenarios require a specific first-slot attack and station draw sequence.
  for (let seed = 0; seed < 100_000; seed++) {
    const attack = nextRandomInteger(seed, 20);
    if (attack.value === 1 && matches(attack.state)) return seed;
  }
  throw new Error('No matching attack seed in the fixture range.');
}

function notices(effects: readonly ArrivalEffect[]) {
  return effects.flatMap(effect => (effect.kind === 'notice' ? [effect.notice] : []));
}

describe('BM1 arrival planet events', () => {
  it('draws once per slot, including missing slots, with no effects in an empty world', () => {
    const input = facts();
    expect(planetPass(input)).toMatchObject({
      randomState: afterAttackChecks(input.randomState, 55),
      effects: [],
      latinum: 0,
    });
  });

  it.each([
    ['unentered', { populationBillions: null, strength: 0, classificationId: 3 }],
    ['unopposed', { opposingGovernmentId: null }],
    ['empty', { populationBillions: 0, strength: 1, classificationId: 3 }],
  ] satisfies [string, Partial<System>][])(
    'skips extra draws for an %s system on a successful attack check',
    (_, overrides) => {
      const seed = seedForAttack(state => nextRandomInteger(state, 100).value === 1);
      const station: Station = {
        rowRef: { kind: 'authored', id: 'target' },
        systemId: 1,
        name: 'Target',
        destructionGroup: 'target',
      };
      expect(planetPass(facts({ randomState: seed, systems: [system(overrides)], stations: [station] }))).toMatchObject(
        {
          randomState: afterAttackChecks(seed, 55),
          effects: [],
          latinum: 0,
        }
      );
    }
  );

  it('destroys a pending constructed site before it can complete or draw for ore', () => {
    const seed = seedForAttack(state => nextRandomInteger(state, 100).value === 1);
    const hit = nextRandomInteger(nextRandomInteger(seed, 20).state, 100);
    const rowRef = { kind: 'constructed', id: 'constructed-1' } as const;
    const input = facts({
      randomState: seed,
      systems: [system()],
      stations: [{ rowRef, systemId: 1, name: 'Pending Ore Site', destructionGroup: 'constructed:' + rowRef.id }],
      completions: [
        {
          stationId: rowRef.id,
          structureId: 78,
          systemId: 1,
          name: 'Pending Ore Site',
          populationDelta: 0,
          strengthDelta: 100,
        },
      ],
    });
    const result = ArrivalOutcomeSchema.parse(production.settleArrival(input));

    expect(result.effects.filter(effect => effect.kind !== 'notice')).toEqual([{ kind: 'destroyStation', rowRef }]);
    expect(notices(result.effects).map(notice => notice.code)).toEqual([
      'planet-attacked',
      'station-attack-destruction',
      'arrival-end',
    ]);
    expect(result.randomState).toBe(afterAttackChecks(hit.state, 54));
  });

  it('rolls present stations in facts order and skips the other row in a destroyed group', () => {
    const seed = seedForAttack(state => {
      const miss = nextRandomInteger(state, 100);
      const hit = nextRandomInteger(miss.state, 100);
      return miss.value !== 1 && hit.value === 1 && nextRandomInteger(hit.state, 100).value === 1;
    });
    const miss = nextRandomInteger(nextRandomInteger(seed, 20).state, 100);
    const groupHit = nextRandomInteger(miss.state, 100);
    const otherHit = nextRandomInteger(groupHit.state, 100);
    const station = (id: string, destructionGroup = id): Station => ({
      rowRef: { kind: 'authored', id },
      systemId: 1,
      name: id,
      destructionGroup,
    });
    const survivor = station('z-survivor');
    const firstAlias = station('b-first-alias', 'shared');
    const skippedAlias = station('a-skipped-alias', 'shared');
    const other = station('m-other');
    const result = planetPass(
      facts({
        randomState: seed,
        systems: [system()],
        stations: [survivor, firstAlias, skippedAlias, other],
      })
    );

    expect(result.effects.filter(effect => effect.kind === 'destroyStation').map(effect => effect.rowRef)).toEqual([
      firstAlias.rowRef,
      other.rowRef,
    ]);
    expect(
      notices(result.effects)
        .filter(notice => notice.code === 'station-attack-destruction')
        .map(notice => notice.message)
    ).toEqual([expect.stringContaining(firstAlias.name), expect.stringContaining(other.name)]);
    expect(result.randomState).toBe(afterAttackChecks(otherHit.state, 54));
  });

  it.each([
    [2.75, true],
    [0.75, false],
  ])('draws income on a %s-day trip using fractional population and whole days', (durationDays, earnsIncome) => {
    const populationBillions = 1.25;
    const input = facts({
      durationDays,
      advanceDays: Math.floor(durationDays),
      systems: [system({ classificationId: 3, opposingGovernmentId: null, populationBillions })],
    });
    const income = nextRandomInteger(nextRandomInteger(input.randomState, 20).state, 30);
    const result = production.settleArrival(input);
    expect(result.effects.filter(effect => effect.kind === 'adjustResource')).toEqual(
      earnsIncome
        ? [
            {
              kind: 'adjustResource',
              resourceId: 'latinum',
              amount: (income.value + 20) * populationBillions * Math.floor(durationDays),
            },
          ]
        : []
    );
    expect(result.randomState).toBe(afterAttackChecks(income.state, 54));
  });

  it('uses the map label for attacks, the planet name for evacuation, and post-evacuation income in slot order', () => {
    // The recovered planet table and map use different names for slot 26.
    const planet = pack.systems.find(row => row.id === 26)!;
    const mapName = constructionDestinationNames[planet.id]!;
    expect(planet.name).not.toBe(mapName);
    const seed = 4712;
    const attack = nextRandomInteger(afterAttackChecks(seed, 25), 20);
    const hit = nextRandomInteger(attack.state, 100);
    expect([attack.value, hit.value]).toEqual([1, 1]);
    const evacuation = nextRandomInteger(hit.state, 2);
    const income = nextRandomInteger(evacuation.state, 30);
    const laterEvacuation = nextRandomInteger(afterAttackChecks(income.state, 24), 2);
    const populationBillions = 4.5;
    const rowRef = { kind: 'authored', id: 'remote-station' } as const;
    const result = planetPass(
      facts({
        randomState: seed,
        systems: [
          system({
            systemId: 50,
            name: 'Other Planet',
            classificationId: 6,
            populationBillions: 0.5,
            strength: 0,
            opposingGovernmentId: null,
          }),
          system({ systemId: planet.id, name: planet.name, populationBillions, strength: -1, classificationId: 3 }),
        ],
        stations: [{ rowRef, systemId: planet.id, name: 'Remote Station', destructionGroup: rowRef.id }],
      })
    );

    expect(result.effects.filter(effect => effect.kind !== 'notice')).toEqual([
      { kind: 'destroyStation', rowRef },
      { kind: 'setStrength', systemId: planet.id, value: 0 },
      { kind: 'adjustPopulation', systemId: planet.id, amount: -(evacuation.value + 1) },
      { kind: 'setStrength', systemId: 50, value: 0 },
      { kind: 'adjustPopulation', systemId: 50, amount: -(laterEvacuation.value + 1) },
    ]);
    expect(notices(result.effects)).toEqual([
      { code: 'planet-attacked', message: expect.stringContaining(mapName) },
      { code: 'station-attack-destruction', message: expect.stringContaining(mapName) },
      { code: 'planet-evacuation', message: expect.stringContaining(`${evacuation.value + 1} billion`) },
      { code: 'planet-evacuation', message: expect.stringContaining('Other Planet') },
    ]);
    const evacuationMessage = notices(result.effects)[2]!.message;
    expect(evacuationMessage).toContain(planet.name);
    expect(evacuationMessage).not.toContain(mapName);
    expect(result.latinum).toBe((income.value + 20) * (populationBillions - evacuation.value - 1) * 2);
    expect(result.randomState).toBe(afterAttackChecks(nextRandomInteger(laterEvacuation.state, 100).state, 5));
  });
});
