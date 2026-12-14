import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import data from '../../modules/demo/public/game/module.json';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import {
  initializePopulation,
  selectPopulation,
  settleProductionArrival,
} from '../../src/features/production/production';
import type { ArrivalEffect, ProductionRules } from '../../src/features/production/production-rules';
import { createTravelPresentation } from '../../src/features/travel/travel-presentation-view';
import { TravelReadout } from '../../src/features/travel/travel-readout';
import { parseSaveSnapshot } from '../../src/persistence/save-snapshot';
import { nextRandomInteger } from '../../src/random/seeded-random';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { createStartConstructionIntent, selectConstructionView } from '../../src/ui/construction-view';
import { createConstructionFixture } from '../fixtures/construction-module';
import { tenderFleetRules } from '../fixtures/fleet-module';
import { rules } from '../fixtures/quiet-demo-rules';

function fixture(settleArrival: ProductionRules['settleArrival']) {
  const base = createConstructionFixture({}, false, content => {
    content.lifecycle.strengthSystemIds.push(1);
    content.systems[0]!.opposingGovernmentId = 2;
  });
  const encounter = vi.fn(({ randomState, population }) => {
    expect(Number.isFinite(population)).toBe(true);
    return { ships: [], randomState: nextRandomInteger(randomState, 11).state };
  });
  const game = createGameModule(base.definition, {
    ...base.rules,
    fleet: tenderFleetRules,
    production: { settleArrival },
    createTravelArrival: ({ destinationSystemId, randomState }) => {
      const { position, rotationDegrees, speedPerFrame, flightMode } = base.definition.systems.find(
        system => system.id === destinationSystemId
      )!.arrival;
      return {
        position,
        rotationDegrees,
        speedPerFrame,
        flightMode,
        randomState: nextRandomInteger(randomState, 7).state,
      };
    },
    createVisitEncounter: encounter,
  });
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  const world = () => store.getState().world!;
  const snapshot = () => store.getState().captureSaveSnapshot();
  const plan = () => {
    const station = world().entities.find(entity => entity.kind === 'station')!;
    store.getState().selectTarget(station.id);
    const view = () => selectConstructionView(store.getState(), game)!;
    expect(store.getState().purchasePlan(view().offers[0]!.purchaseIntent)).toBe(true);
    return (name: string) => {
      expect(store.getState().startConstruction(createStartConstructionIntent(view(), 0, name, null)!)).toBe(true);
    };
  };
  const select = (id: number) => store.getState().selectDestination({ destinationSystemId: id });
  const jump = (id: number) => {
    select(id);
    const arrived = store.getState().travelToSelectedDestination()!;
    expect(arrived).not.toBeNull();
    store.getState().finishTravel(arrived);
    return arrived;
  };
  return { game, store, world, snapshot, plan, select, jump, encounter };
}

describe('optional production on travel', () => {
  it('initializes remote research population without entry and preserves it on the first visit and restore', () => {
    const settle = vi.fn<ProductionRules['settleArrival']>(facts => ({
      randomState: facts.randomState,
      effects: facts.systems.find(row => row.systemId === 2)!.entered
        ? []
        : [
            { kind: 'initializePopulation', systemId: 2 },
            { kind: 'adjustPopulation', systemId: 2, amount: 0.75 },
          ],
    }));
    const { game, store, world, snapshot, encounter, jump } = fixture(settle);
    const before = world();
    const population = game.definition.systems[1]!.initialPopulationBillions + 0.75;
    encounter.mockClear();
    const discovered = settleProductionArrival(before, game, {
      originSystemId: 1,
      destinationSystemId: 3,
      durationDays: 0,
      advanceDays: 0,
    });
    expect(discovered.production?.population.find(row => row.systemId === 2)?.populationBillions).toBe(population);
    expect(discovered.entities).toBe(before.entities);
    expect(discovered.lifecycle).toBe(before.lifecycle);
    expect(discovered.missions).toBe(before.missions);
    expect(discovered.randomState).toBe(before.randomState);
    expect(encounter).not.toHaveBeenCalled();
    expect(initializePopulation(discovered, game, 2)).toBe(discovered);
    const saved = snapshot();
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify({ ...saved, world: discovered })));
    expect(world()).toEqual(discovered);
    jump(2);
    expect(settle.mock.calls.at(-1)![0].systems.find(row => row.systemId === 2)).toMatchObject({
      entered: true,
      populationBillions: population,
    });
    expect(selectPopulation(world(), game.definition.systems[1]!)).toBe(population);
    expect(encounter).toHaveBeenLastCalledWith(expect.objectContaining({ population }));
  });

  it('uses the existing owners for every effect and preserves transition and draw order', () => {
    const settle = vi.fn<ProductionRules['settleArrival']>(facts => {
      if (!facts.completions.length) return { effects: [], randomState: facts.randomState };
      expect(facts.systems.find(row => row.systemId === 1)).toMatchObject({
        governmentId: 1,
        opposingGovernmentId: 2,
      });
      expect(facts.systems.find(row => row.systemId === 3)?.populationBillions).toBeNull();
      expect(facts.standingAt.find(row => row.systemId === 1)?.value).toBe(4);
      expect(facts.standingAt.find(row => row.systemId === 2)?.value).toBe(0);
      expect(facts.standingAt.find(row => row.systemId === 4)).toBeUndefined();
      expect(facts.stations.find(row => row.rowRef.id === 'weft-north-record')?.destructionGroup).toBe(
        facts.stations.find(row => row.rowRef.id === 'weft-south-record')?.destructionGroup
      );
      expect(
        facts.fleet.map(({ shipId, maintenanceCost, cargoCapacity }) => ({ shipId, maintenanceCost, cargoCapacity }))
      ).toEqual(
        facts.fleet.map(({ shipId }) => ({
          shipId,
          maintenanceCost: data.content.entityDefinitions[0]!.sizeClass,
          cargoCapacity: data.content.entityDefinitions[0]!.cargoCapacity,
        }))
      );
      expect(Object.isFrozen(facts.stations[0]!.rowRef)).toBe(true);
      return {
        randomState: nextRandomInteger(facts.randomState, 3).state,
        effects: [
          { kind: 'destroyStation', rowRef: { kind: 'constructed', id: 'constructed-2' } },
          { kind: 'destroyStation', rowRef: { kind: 'authored', id: 'weft-north-record' } },
          { kind: 'setStrength', systemId: 1, value: 10000 },
          { kind: 'adjustStrength', systemId: 1, amount: -2 },
          { kind: 'adjustPopulation', systemId: 1, amount: -5 },
          {
            kind: 'completeStation',
            rowRef: { kind: 'constructed', id: 'constructed-1' },
            populationDelta: -1,
            strengthDelta: 7,
          },
          { kind: 'notice', notice: { code: 'population-settled', message: 'Research population adjusted.' } },
          { kind: 'setOreYield', tons: 4 },
          { kind: 'adjustResource', resourceId: 'credits', amount: -5 },
          { kind: 'adjustResource', resourceId: 'fuel', amount: 2 },
          { kind: 'relocateShip', shipId: 'owned-1', systemId: 1 },
          { kind: 'removeShip', shipId: 'owned-2' },
        ],
      };
    });
    const { game, store, world, snapshot, plan, jump, select, encounter } = fixture(settle);
    const home = game.definition.systems[0]!;
    expect(world().production).toEqual({
      population: [{ systemId: 1, populationBillions: home.initialPopulationBillions }],
      oreYield: 0,
    });
    expect(encounter).toHaveBeenLastCalledWith(expect.objectContaining({ population: home.initialPopulationBillions }));
    const begin = plan();
    begin('First');
    begin('Second');
    const saved = snapshot();
    store.getState().restoreSaveSnapshot({
      ...saved,
      world: {
        ...saved.world,
        fleet: {
          ...saved.world.fleet,
          nextOwnedShipSequence: 3,
          ships: [1, 2].map(n => ({
            id: 'owned-' + n,
            definitionId: 1,
            name: 'Tender ' + n,
            raceId: null,
            systemId: 2,
          })),
        },
      },
    });

    jump(2);
    expect(world().construction?.stations.map(row => row.phase)).toEqual([
      { kind: 'pending', progress: -1.25 },
      { kind: 'pending', progress: -1.25 },
    ]);
    expect(world().production?.population.map(row => row.systemId)).toEqual([1, 2]);
    select(1);
    const before = world();
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(arrival.construction?.stations.map(row => row.phase.kind)).toEqual(['complete', 'destroyed']);
    expect(arrival.lifecycle.stationMembershipOverrides.map(row => row.stationRecordId).sort()).toEqual([
      'weft-north-record',
      'weft-south-record',
    ]);
    expect(arrival.lifecycle.systemStrength.find(row => row.systemId === 1)?.value).toBe(10005);
    expect(selectPopulation(arrival, home)).toBe(home.initialPopulationBillions - 6);
    expect(encounter).toHaveBeenLastCalledWith(
      expect.objectContaining({ population: home.initialPopulationBillions - 6 })
    );
    expect(arrival.production?.oreYield).toBe(4);
    expect(selectPlayerEntity(arrival).inventory.resources).toMatchObject({
      credits: selectPlayerEntity(before).inventory.resources.credits! - 5,
      fuel: selectPlayerEntity(before).inventory.resources.fuel! + 1,
    });
    expect(arrival.fleet?.ships).toMatchObject([{ id: 'owned-1', systemId: 1 }]);
    expect(arrival.fleet?.deployments).toHaveLength(1);
    expect(arrival.fleet?.nextOwnedShipSequence).toBe(3);
    const placement = nextRandomInteger(nextRandomInteger(before.randomState, 3).state, 7);
    expect(encounter).toHaveBeenLastCalledWith(expect.objectContaining({ randomState: placement.state }));
    const afterEncounter = nextRandomInteger(placement.state, 11).state;
    // The deployed tender takes two draws and the destination market takes one.
    const afterFleet = nextRandomInteger(nextRandomInteger(afterEncounter, 40).state, 30).state;
    expect(arrival.randomState).toBe(nextRandomInteger(afterFleet, 1).state);
    const presentation = createTravelPresentation(before, arrival, game, null, 1, 0);
    expect(presentation.fuelUnits).toBe(1);
    expect(presentation.arrivalNotices?.map(notice => notice.message)).toEqual([
      'First completed in Quiet Reach.',
      'Research population adjusted.',
    ]);
    const report = renderToStaticMarkup(
      createElement(TravelReadout, {
        definition: game.definition,
        travel: presentation,
        routePhase: 'ready',
        onDismissTravel: () => {},
      })
    );
    expect(report).toContain('<li>First completed in Quiet Reach.</li><li>Research population adjusted.</li>');

    expect(() => snapshot()).toThrow('Travel must finish');
    store.getState().rollbackFailedTravel(arrival);
    expect(world()).toBe(before);
    expect(jump(1)).toEqual(arrival);
    const committed = snapshot();
    settle.mockClear();
    encounter.mockClear();
    store.getState().restoreSaveSnapshot(committed);
    expect(world()).toEqual(committed.world);
    expect(settle).not.toHaveBeenCalled();
    expect(encounter).not.toHaveBeenCalled();
    expect(jump(2).arrivalNotices).toEqual([]);
    expect(world().production?.oreYield).toBe(4);
    expect(selectPopulation(world(), home)).toBe(home.initialPopulationBillions - 6);
  });

  it.each<ArrivalEffect>([
    { kind: 'adjustResource', resourceId: 'credits', amount: -1e6 },
    { kind: 'adjustResource', resourceId: 'missing', amount: 1 },
    { kind: 'adjustPopulation', systemId: 2, amount: 1 },
    { kind: 'setPopulation', systemId: 2, value: 1 },
    { kind: 'initializePopulation', systemId: 999 },
    { kind: 'adjustStrength', systemId: 2, amount: 1 },
    { kind: 'setOreYield', tons: -1 },
    {
      kind: 'completeStation',
      rowRef: { kind: 'constructed', id: 'constructed-1' },
      populationDelta: 1,
      strengthDelta: 1,
    },
    { kind: 'destroyStation', rowRef: { kind: 'authored', id: 'missing-record' } },
    { kind: 'relocateShip', shipId: 'owned-1', systemId: 999 },
    { kind: 'removeShip', shipId: 'owned-1' },
  ])('publishes nothing for invalid $kind', effect => {
    const { world, select, store, snapshot } = fixture(facts => ({
      randomState: nextRandomInteger(facts.randomState, 3).state,
      effects: [{ kind: 'setOreYield', tons: 3 }, effect],
    }));
    select(2);
    const before = world();
    expect(() => store.getState().travelToSelectedDestination()).toThrow();
    expect(world()).toBe(before);
    expect(snapshot().world.production?.oreYield).toBe(0);
  });

  it('rejects forged population scopes and a missing capability state before restore', () => {
    const { snapshot, game } = fixture(({ randomState }) => ({ effects: [], randomState }));
    const saved = snapshot();
    for (const production of [
      undefined,
      { population: [], oreYield: 0 },
      {
        population: [
          { systemId: 1, populationBillions: 1 },
          { systemId: 999, populationBillions: 1 },
        ],
        oreYield: 0,
      },
      {
        population: [
          { systemId: 1, populationBillions: 1 },
          { systemId: 1, populationBillions: 2 },
        ],
        oreYield: 0,
      },
    ]) {
      expect(() => parseSaveSnapshot({ ...saved, world: { ...saved.world, production } }, game)).toThrow();
    }
  });

  it('rolls back remote population creation when a later effect fails', () => {
    const { store, world, select } = fixture(facts => ({
      randomState: nextRandomInteger(facts.randomState, 3).state,
      effects: [
        { kind: 'initializePopulation', systemId: 2 },
        { kind: 'adjustResource', resourceId: 'credits', amount: -1e9 },
      ],
    }));
    select(2);
    const before = world();
    expect(() => store.getState().travelToSelectedDestination()).toThrow();
    expect(world()).toBe(before);
    expect(world().production?.population.some(row => row.systemId === 2)).toBe(false);
  });

  it('keeps production absent from the demo world, saves and draw stream', () => {
    const game = createGameModule(data, rules);
    const store = createAppStore(game);
    store.getState().startGame('surveyor');
    const before = store.getState().captureSaveSnapshot();
    store.getState().selectDestination({ destinationSystemId: 2 });
    const departure = store.getState().world!;
    expect(initializePopulation(departure, game, 2)).toBe(departure);
    const arrived = store.getState().travelToSelectedDestination()!;
    store.getState().finishTravel(arrived);
    const after = store.getState().captureSaveSnapshot();
    // The existing destination market consumes one draw. Production adds none.
    expect(after.world.randomState).toBe(nextRandomInteger(before.world.randomState, 1).state);
    expect(after.world).not.toHaveProperty('production');
    expect(after.world).not.toHaveProperty('arrivalNotices');
    expect(Object.keys(after.world).sort()).toEqual(Object.keys(before.world).sort());
    const travel = createTravelPresentation(departure, arrived, game, null, 1, 0);
    expect(travel).not.toHaveProperty('arrivalNotices');
    const report = renderToStaticMarkup(
      createElement(TravelReadout, {
        definition: game.definition,
        travel,
        routePhase: 'ready',
        onDismissTravel: () => {},
      })
    );
    expect(report).not.toContain('Arrival events');
    expect(() => parseSaveSnapshot({ ...after, world: { ...after.world, production: undefined } }, game)).toThrow();
  });
});
