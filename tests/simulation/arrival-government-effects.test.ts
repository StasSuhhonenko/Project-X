import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { selectSystemGovernments } from '../../src/features/governments/governments';
import type { ArrivalEffect, ArrivalFacts } from '../../src/features/production/production-rules';
import { nextRandomInteger } from '../../src/random/seeded-random';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { createConstructionFixture } from '../fixtures/construction-module';
import { surveyGovernments } from '../fixtures/governments-module';

const generated = (ref = 'survey', systemId = 2): ArrivalEffect => ({
  kind: 'generateStation',
  systemId,
  ref,
  structureDefinitionId: 2,
  name: 'Research platform',
  positionOffset: { x: 7, y: -8 },
  rotationDegrees: 120,
  initialProgress: -2.5,
});
const complete = (ref = 'survey'): ArrivalEffect => ({
  kind: 'completeStation',
  rowRef: { kind: 'generated', ref },
  populationDelta: 1,
  strengthDelta: 5,
});
const destroy = (ref = 'survey'): ArrivalEffect => ({ kind: 'destroyStation', rowRef: { kind: 'generated', ref } });
const assign: ArrivalEffect = {
  kind: 'assignGovernment',
  assignment: { systemId: 2, governmentId: 2, opposingGovernmentId: null, classificationId: 202 },
};

// This content declares neither the survey council nor its government-only district.
const { additionalSystems: _surveyDistrict, ...arrivalGovernments } = surveyGovernments;

function setup(
  effects: readonly ArrivalEffect[],
  options: { governments?: boolean; construction?: boolean; badEntry?: boolean } = {}
) {
  const base = createConstructionFixture({}, true, content => content.lifecycle.strengthSystemIds.push(1, 2));
  const settle = vi.fn((facts: ArrivalFacts) => ({
    effects,
    randomState: nextRandomInteger(facts.randomState, 7).state,
  }));
  const game = createGameModule(base.definition, {
    ...base.rules,
    construction: options.construction === false ? undefined : base.rules.construction,
    governments: options.governments === false ? undefined : arrivalGovernments,
    production: { settleArrival: settle },
    estimateTravel: () => ({ durationDays: 2.5, advanceDays: 2, fuelResourceId: 'fuel', fuelUnits: 1 }),
    createTravelArrival: options.badEntry
      ? () => {
          throw Error('Entry failed.');
        }
      : undefined,
  });
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  const saved = store.getState().captureSaveSnapshot();
  store.getState().restoreSaveSnapshot({
    ...saved,
    world: {
      ...saved.world,
      production: {
        ...saved.world.production!,
        population: [...saved.world.production!.population, { systemId: 2, populationBillions: 1 }],
      },
    },
  });
  store.getState().selectDestination({ destinationSystemId: 2 });
  return { game, store, settle, before: store.getState().world! };
}

describe('ordered arrival government effects', () => {
  it('commits destination government changes and generated completion before spatial entry, then restores without replay', () => {
    const { game, store, settle, before } = setup([
      assign,
      { kind: 'setPopulation', systemId: 2, value: 3 },
      generated(),
      complete(),
    ]);
    const arrived = store.getState().travelToSelectedDestination()!;
    expect(selectSystemGovernments(arrived, game.definition.systems[1]!)).toEqual({
      governmentId: 2,
      opposingGovernmentId: null,
    });
    expect(arrived.production?.population.find(row => row.systemId === 2)?.populationBillions).toBe(4);
    expect(arrived.lifecycle.systemStrength.find(row => row.systemId === 2)?.value).toBe(
      before.lifecycle.systemStrength.find(row => row.systemId === 2)!.value + 5
    );
    expect(arrived.construction?.stations[0]).toMatchObject({ systemId: 2, phase: { kind: 'complete' } });
    expect(arrived.construction?.stations[0]).not.toHaveProperty('hiddenUntilEntry');
    expect(arrived.construction?.stations[0]).not.toHaveProperty('ref');
    expect(arrived.entities.some(entity => entity.kind === 'station' && entity.stationId === 'constructed-1')).toBe(
      true
    );
    expect(arrived.construction?.deployments).toHaveLength(1);
    expect(arrived.arrivalNotices?.map(notice => notice.code)).toEqual(['construction-complete']);
    expect(selectPlayerEntity(arrived).inventory.resources.fuel).toBe(
      selectPlayerEntity(before).inventory.resources.fuel! - 1
    );
    store.getState().finishTravel(arrived);
    const saved = store.getState().captureSaveSnapshot();
    settle.mockClear();
    store.getState().restoreSaveSnapshot(saved);
    expect(store.getState().world).toEqual(saved.world);
    expect(settle).not.toHaveBeenCalled();
  });

  it('keeps offscreen generated sites hidden while advancing them by the same increment', () => {
    const { store, settle } = setup([generated('remote', 1), complete('remote')]);
    const arrived = store.getState().travelToSelectedDestination()!;
    expect(arrived.construction?.stations[0]).toMatchObject({
      systemId: 1,
      hiddenUntilEntry: true,
      phase: { kind: 'complete' },
    });
    expect(arrived.construction?.deployments).toEqual([]);
    expect(arrived.entities.some(entity => entity.kind === 'station' && entity.stationId === 'constructed-1')).toBe(
      false
    );
    store.getState().finishTravel(arrived);
    const saved = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(saved);
    expect(store.getState().world?.construction?.stations[0]?.hiddenUntilEntry).toBe(true);
    settle.mockImplementation(facts => ({ effects: [], randomState: facts.randomState }));
    store.getState().selectDestination({ destinationSystemId: 1 });
    const reentered = store.getState().travelToSelectedDestination()!;
    expect(reentered.construction?.stations[0]).not.toHaveProperty('hiddenUntilEntry');
    expect(reentered.construction?.deployments).toHaveLength(1);
    expect(
      reentered.entities.filter(entity => entity.kind === 'station' && entity.stationId === 'constructed-1')
    ).toHaveLength(1);
    expect(reentered.arrivalNotices).toEqual([]);
  });

  it('advances generated pending sites and exposes them only at destination entry', () => {
    const request = { ...generated(), initialProgress: -10 } as ArrivalEffect;
    const { store } = setup([request]);
    const arrived = store.getState().travelToSelectedDestination()!;
    expect(arrived.construction?.stations[0]?.phase).toEqual({ kind: 'pending', progress: -7.5 });
    expect(arrived.construction?.stations[0]).not.toHaveProperty('hiddenUntilEntry');
    expect(
      arrived.entities.find(entity => entity.kind === 'station' && entity.stationId === 'constructed-1')
    ).toMatchObject({ construction: 'pending' });
  });

  it.each([false, true])(
    'destroys a generated site after completion=%s without resurrecting it on entry',
    completed => {
      const { store } = setup([generated(), ...(completed ? [complete()] : []), destroy()]);
      const arrived = store.getState().travelToSelectedDestination()!;
      expect(arrived.construction?.stations[0]?.phase).toEqual({ kind: 'destroyed' });
      expect(arrived.construction?.stations[0]?.hiddenUntilEntry).toBe(true);
      expect(arrived.construction?.deployments).toEqual([]);
      expect(arrived.entities.some(entity => entity.kind === 'station' && entity.stationId === 'constructed-1')).toBe(
        false
      );
    }
  );

  it('freezes current government, classification, structure, name and entered facts', () => {
    const { store, settle } = setup([]);
    store.getState().travelToSelectedDestination();
    const facts = settle.mock.calls[0]![0];
    expect(facts.systems.find(row => row.systemId === 1)).toMatchObject({
      entered: true,
      governmentId: 1,
      classificationId: 101,
    });
    expect(facts.systems.find(row => row.systemId === 3)).toMatchObject({ entered: false, populationBillions: null });
    expect(facts.governments).not.toEqual([]);
    expect(facts.structures.find(row => row.id === 2)).toHaveProperty('constructionScale');
    [
      facts,
      facts.systems,
      facts.systems[0],
      facts.governments,
      facts.governments[0],
      facts.structures,
      facts.structures[0],
    ].forEach(value => expect(Object.isFrozen(value)).toBe(true));
  });

  const invalidCases: readonly (readonly [string, readonly unknown[]])[] = [
    ['forward generated reference', [destroy(), generated()]],
    ['unknown generated reference', [destroy('missing')]],
    ['unknown completion reference', [complete('missing')]],
    [
      'authored completion',
      [
        {
          kind: 'completeStation',
          rowRef: { kind: 'authored', id: 'home-platform-record' },
          populationDelta: 1,
          strengthDelta: 1,
        },
      ],
    ],
    ['duplicate reference', [generated(), generated()]],
    ['empty reference', [{ ...generated(), ref: '' }]],
    ['unknown generation system', [generated('survey', 999)]],
    ['unknown structure', [{ ...generated(), structureDefinitionId: 999 }]],
    ['malformed generation', [{ ...generated(), initialProgress: 0 }]],
    ['unknown government', [{ kind: 'assignGovernment', assignment: { systemId: 2, governmentId: 999 } }]],
    ['unknown classification', [{ kind: 'assignGovernment', assignment: { systemId: 2, classificationId: 3 } }]],
    ['unknown assignment system', [{ kind: 'assignGovernment', assignment: { systemId: 999, governmentId: 1 } }]],
    ['unentered population', [{ kind: 'setPopulation', systemId: 3, value: 1 }]],
    ['nonready completion', [{ ...generated(), initialProgress: -10 }, complete()]],
    ['destroyed completion', [generated(), destroy(), complete()]],
    ['duplicate completion', [generated(), complete(), complete()]],
    ['out-of-order completion', [generated(), generated('second'), complete('second'), complete()]],
    ['unsettled generated completion', [generated()]],
    ['repeated destruction', [generated(), destroy(), destroy()]],
    [
      'guessed constructed id for a new site',
      [generated(), { kind: 'destroyStation', rowRef: { kind: 'constructed', id: 'constructed-1' } }],
    ],
    [
      'guessed constructed id for a new completion',
      [
        generated(),
        {
          kind: 'completeStation',
          rowRef: { kind: 'constructed', id: 'constructed-1' },
          populationDelta: 1,
          strengthDelta: 5,
        },
      ],
    ],
    ['generation in an unentered system', [{ ...generated('offscreen', 3), initialProgress: -10 }]],
    [
      'invalid later resource',
      [generated(), complete(), { kind: 'adjustResource', resourceId: 'credits', amount: -1e9 }],
    ],
  ];
  it.each(invalidCases)(
    'rolls back government, resources, notices, allocator and random stream for %s',
    (_name, invalid) => {
      const { store, before } = setup([
        assign,
        { kind: 'notice', notice: { code: 'test', message: 'Uncommitted' } },
        ...invalid,
      ] as ArrivalEffect[]);
      const frozen = JSON.stringify(before);
      expect(() => store.getState().travelToSelectedDestination()).toThrow();
      expect(store.getState().world).toBe(before);
      expect(JSON.stringify(before)).toBe(frozen);
      expect(before.construction?.nextStationSequence).toBe(1);
    }
  );

  it.each([
    ['governments', { governments: false }, [assign]],
    ['construction', { construction: false }, [generated()]],
    ['entry', { badEntry: true }, [assign, generated(), complete()]],
  ] as const)('rolls back when %s capability or destination entry fails', (_name, options, effects) => {
    const { store, before } = setup(effects, options);
    expect(() => store.getState().travelToSelectedDestination()).toThrow();
    expect(store.getState().world).toBe(before);
  });
});
