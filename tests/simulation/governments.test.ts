import { describe, expect, it, vi } from 'vitest';
import { createMapReadModel } from '../../modules/bm1/features/travel/ui/map/map-read-model';
import data from '../../modules/demo/public/game/module.json';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import {
  assignSystemGovernments,
  selectSystemClassification,
  selectSystemGovernments,
} from '../../src/features/governments/governments';
import { enterGovernmentSystem } from '../../src/features/governments/governments-entry';
import * as populationOwner from '../../src/features/production/production';
import { selectRouteView } from '../../src/features/travel/route-view';
import { createSaveSnapshot, parseSaveSnapshot } from '../../src/persistence/save-snapshot';
import { effectivePresentationDefinition, effectiveSystem } from '../../src/simulation/features/effective-stations';
import { initializeSystemVisit } from '../../src/simulation/features/system-visit';
import { transport } from '../../src/simulation/features/transport';
import { parseWorldState, selectPlayerEntity } from '../../src/simulation/model/world-state';
import { createGovernmentFixture, surveyGovernments } from '../fixtures/governments-module';
import { rules } from '../fixtures/quiet-demo-rules';

function setup() {
  const game = createGovernmentFixture();
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  return { game, store, world: store.getState().world!, home: game.definition.systems[0]! };
}

describe('optional current system governments', () => {
  it('uses declared fallback, explicit null, partial merging and separate observations', () => {
    const { game, world, home } = setup();
    expect(selectSystemGovernments(world, home)).toEqual({ governmentId: 1, opposingGovernmentId: null });
    expect(selectSystemClassification(world, 2)).toBeNull();
    const transferred = assignSystemGovernments(world, game, [
      { systemId: 1, governmentId: 2, opposingGovernmentId: 1 },
    ]);
    const cleared = assignSystemGovernments(transferred, game, [{ systemId: 1, governmentId: null }]);
    expect(selectSystemGovernments(cleared, home)).toEqual({ governmentId: null, opposingGovernmentId: 1 });
    expect(selectSystemClassification(cleared, 1)).toBe(101);
    expect(home.governmentId).toBe(1);
    expect(world.randomState).toBe(cleared.randomState);
    expect(Object.isFrozen(cleared.governments?.[0])).toBe(true);
  });

  it('canonicalises defaults and removes empty records', () => {
    const { game, world } = setup();
    const assigned = assignSystemGovernments(world, game, [
      { systemId: 2, governmentId: 2, opposingGovernmentId: null },
    ]);
    const reset = assignSystemGovernments(assigned, game, [
      { systemId: 2, governmentId: null, opposingGovernmentId: 1 },
    ]);
    expect(reset.governments).toEqual(world.governments);
  });

  it.each(
    [
      [{ systemId: 999, governmentId: 1 }],
      [{ systemId: 1, governmentId: 999 }],
      [{ systemId: 1, opposingGovernmentId: 999 }],
      [{ systemId: 1, classificationId: 1 }],
      [{ systemId: 1, governmentId: NaN }],
      [{ systemId: 1 }, { systemId: 1 }],
    ].map(changes => ({ changes }))
  )('rejects invalid batches atomically: %j', ({ changes }) => {
    const { game, world } = setup();
    const before = JSON.stringify(world);
    expect(() => assignSystemGovernments(world, game, [{ systemId: 2, governmentId: 2 }, ...changes])).toThrow();
    expect(JSON.stringify(world)).toBe(before);
  });

  it('validates classification declarations at activation', () => {
    const { game } = setup();
    for (const classificationIds of [[101, 101], [0], [NaN]]) {
      expect(() =>
        createGameModule(game.definition, { ...game.rules, governments: { ...surveyGovernments, classificationIds } })
      ).toThrow();
    }
  });

  it('round-trips observations without entry or rerolls and validates restored identities', () => {
    const { game, world } = setup();
    const assigned = assignSystemGovernments(world, game, [
      { systemId: 2, governmentId: 2, opposingGovernmentId: null, classificationId: 202 },
    ]);
    const saved = createSaveSnapshot(assigned, 'surveyor', game);
    expect(parseSaveSnapshot(JSON.parse(JSON.stringify(saved)), game).world).toEqual(assigned);
    for (const record of [
      { systemId: 999 },
      { systemId: 1, governmentId: 999 },
      { systemId: 1, classificationId: 7 },
    ]) {
      expect(() => parseSaveSnapshot({ ...saved, world: { ...saved.world, governments: [record] } }, game)).toThrow();
    }
    expect(() =>
      parseSaveSnapshot({ ...saved, world: { ...saved.world, governments: [{ systemId: 1 }, { systemId: 1 }] } }, game)
    ).toThrow();
    // Restore only accepts records the assignment operation can produce.
    const declared = game.definition.systems.find(row => row.id === 2)!;
    for (const record of [
      { systemId: 2 },
      { systemId: 2, governmentId: declared.governmentId },
      { systemId: 2, opposingGovernmentId: declared.opposingGovernmentId },
    ]) {
      expect(() => parseSaveSnapshot({ ...saved, world: { ...saved.world, governments: [record] } }, game)).toThrow();
    }
    expect(() => parseSaveSnapshot({ ...saved, saveSchemaVersion: 22 }, game)).toThrow();
  });

  it('establishes population before classifying and only reclassifies at entry', () => {
    const { game, world } = setup();
    const productionEntry = vi.spyOn(populationOwner, 'enterProductionSystem');
    const classifyEntry = vi.fn(facts => {
      expect(productionEntry).toHaveBeenCalledTimes(1);
      expect(facts.populationBillions).toBe(game.definition.systems[0]!.initialPopulationBillions);
      return 202;
    });
    const changed = createGameModule(game.definition, {
      ...game.rules,
      governments: { ...surveyGovernments, classifyEntry },
    });
    const { production: _production, governments: _governments, ...bare } = world;
    const entered = initializeSystemVisit(bare, changed, 'surveyor');
    expect(entered.production?.population[0]?.systemId).toBe(1);
    expect(selectSystemClassification(entered, 1)).toBe(202);
    expect(classifyEntry).toHaveBeenCalledTimes(1);
    parseSaveSnapshot(createSaveSnapshot(entered, 'surveyor', changed), changed);
    expect(classifyEntry).toHaveBeenCalledTimes(1);
    productionEntry.mockRestore();
  });

  it('omits the capability, save key, route facts and entry work in the shipped demo', () => {
    const game = createGameModule(data, rules);
    const store = createAppStore(game);
    store.getState().startGame('surveyor');
    const world = store.getState().world!;
    expect(world.governments ?? null).toBeNull();
    expect(world).not.toHaveProperty('governments');
    expect(createSaveSnapshot(world, 'surveyor', game).world).not.toHaveProperty('governments');
    expect(selectRouteView(store.getState(), game)).not.toHaveProperty('governments');
    expect(enterGovernmentSystem(world, game)).toBe(world);
    expect(() => assignSystemGovernments(world, game, [])).toThrow();
  });

  it('projects transferred offscreen systems and invalidates cached route facts without observing them', () => {
    const { game, store, world, home } = setup();
    const route = selectRouteView(store.getState(), game);
    const assigned = assignSystemGovernments(world, game, [
      { systemId: 1, governmentId: 2 },
      { systemId: 2, governmentId: 2, classificationId: 202 },
    ]);
    const view = selectRouteView({ ...store.getState(), world: assigned }, game);
    expect(view).not.toBe(route);
    expect(view?.governments?.find(row => row.systemId === 2)).toMatchObject({
      governmentId: 2,
      classificationId: 202,
    });
    expect(effectiveSystem(assigned, game, home).governmentId).toBe(2);
    expect(
      effectivePresentationDefinition(assigned.construction, game, assigned.governments).systems[0]?.governmentId
    ).toBe(2);
    expect(home.governmentId).toBe(1);
  });
});

describe('survey settlement Transport policy', () => {
  it('applies independent assignments in order without mission or equipment capability', () => {
    const { game: base, world } = setup();
    const policy = vi.fn(facts => {
      expect(Object.isFrozen(facts)).toBe(true);
      expect(Object.isFrozen(facts.experience)).toBe(true);
      expect(facts.technologyWeaponIds).toEqual([]);
      if (!facts.overlapsPlanet) return null;
      return {
        outcome: 'claimed' as const,
        notice: 'Survey district registered.',
        randomState: facts.randomState,
        effects: [
          {
            kind: 'assignGovernment' as const,
            assignment: { systemId: facts.systemId, governmentId: 2, classificationId: 202 },
          },
          { kind: 'setPopulation' as const, value: 0.125 },
          { kind: 'setStrength' as const, value: 17 },
          { kind: 'setStanding' as const, value: 8 },
          { kind: 'progression' as const, delta: { experience: { fieldcraft: 2 }, tallies: { journeys: 1 } } },
        ],
      };
    });
    const game = createGameModule(base.definition, {
      ...base.rules,
      missions: undefined,
      boarding: undefined,
      governments: { ...surveyGovernments, colonise: policy },
    });
    const player = selectPlayerEntity(world);
    const planet = world.entities.find(row => row.kind === 'planet')!;
    const ready = parseWorldState({
      ...world,
      missions: null,
      entities: world.entities.map(row =>
        row.id !== player.id
          ? row
          : { ...player, equipment: null, location: { ...player.location, position: planet.location.position } }
      ),
    });
    const next = transport(ready, game);
    expect(policy).toHaveBeenCalledTimes(1);
    expect(selectSystemGovernments(next, game.definition.systems[0]!).governmentId).toBe(2);
    expect(selectSystemClassification(next, 1)).toBe(202);
    expect(next.production?.population[0]?.populationBillions).toBe(0.125);
    expect(next.lifecycle.systemStrength.find(row => row.systemId === 1)?.value).toBe(17);
    expect(next.lifecycle.systemStanding.find(row => row.systemId === 1)?.value).toBe(8);
    expect(next.progression!.experience.fieldcraft).toBe(ready.progression!.experience.fieldcraft! + 2);
    expect(next.randomState).toBe(ready.randomState);
    expect(next.progression!.randomState).toBe(ready.progression!.randomState);
    expect(selectPlayerEntity(next).feedback.notice?.message).toBe('Survey district registered.');
  });
  it('requires Transport reach for missions and colonisation at activation', () => {
    const { game } = setup();
    expect(() => createGameModule(game.definition, { ...game.rules, transport: undefined })).toThrow('Transport reach');
    expect(() =>
      createGameModule(game.definition, {
        ...game.rules,
        transport: undefined,
        missions: undefined,
        governments: { ...surveyGovernments, colonise: () => null },
      })
    ).toThrow('Transport reach');
  });
  it('adds no marker art in the shipped demo and does no surface work without Transport', () => {
    const game = createGameModule(data, rules);
    const store = createAppStore(game);
    store.getState().startGame('surveyor');
    expect(createMapReadModel(selectRouteView(store.getState(), game)!, null, 'current').markers).toEqual([]);
    const { world, game: enabled } = setup();
    const absent = {
      ...enabled,
      rules: { ...enabled.rules, missions: undefined, boarding: undefined, transport: undefined },
    };
    expect(transport(world, absent)).toBe(world);
  });
  it('preserves world identity for a null decision and skips empty held technology positions', () => {
    const { game: base, world } = setup();
    const policy = vi.fn(() => null);
    const game = createGameModule(base.definition, {
      ...base.rules,
      missions: undefined,
      boarding: undefined,
      governments: { ...surveyGovernments, colonise: policy },
    });
    const next = transport(world, game);
    expect(next).toBe(world);
    expect(policy.mock.calls).toHaveLength(1);
  });
});
