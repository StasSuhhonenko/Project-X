/** S15 selection and independent route policy without a travel transition. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { AppStoreProvider } from '../../src/app/app-store-context';
import { createGameModule } from '../../src/content/game-module';
import { MapReadout } from '../../src/features/travel/map-panel';
import { selectRouteView } from '../../src/features/travel/route-view';
import { quoteSelectedTravel } from '../../src/features/travel/travel-quote';
import { selectPlayerEntity, WorldStateSchema, type WorldState } from '../../src/simulation/model/world-state';

const gameModule = createGameModule(demo, rules);
const create = () => {
  const store = createAppStore(gameModule);
  store.getState().startGame('surveyor');
  return store;
};
const quote = (world: WorldState) => {
  const vessel = gameModule.catalog.getShipDefinition(selectPlayerEntity(world).definitionId)!;
  return quoteSelectedTravel(world, {
    systems: gameModule.definition.systems,
    vessel,
    resourceIds: gameModule.definition.resources.map(resource => resource.id),
    rules,
  });
};

describe('map selection and travel estimate', () => {
  it('keeps selection in the world and quotes independent circular route time and fuel', () => {
    const store = create();
    const before = store.getState().world!;
    expect(quote(before)).toBeNull();
    store.getState().selectDestination({ destinationSystemId: 2 });
    const selected = store.getState().world!;
    expect(selected.selectedDestinationSystemId).toBe(2);
    expect(selectPlayerEntity(selected).location.systemId).toBe(1);
    expect(selected.tick).toBe(before.tick);
    const estimate = quote(selected);
    expect(estimate).toEqual({
      status: 'estimated',
      destinationSystemId: 2,
      routeEvidence: 'authored',
      durationDays: 7,
      advanceDays: 7,
      fuelResourceId: 'fuel',
      fuelUnits: 4,
    });
    expect(Object.isFrozen(estimate)).toBe(true);
    const html = renderToStaticMarkup(
      createElement(
        AppStoreProvider,
        { store: { ...store, getInitialState: () => store.getState() } },
        createElement(MapReadout, {
          route: selectRouteView(store.getState(), gameModule),
          routePhase: 'ready',
          routeError: null,
          onSelectDestination: () => undefined,
          onDepart: () => undefined,
        })
      )
    );
    expect(html).toContain('Current system: Quiet Reach');
    expect(html).toContain('Selected destination: Copper Vale');
    expect(html).toContain('Estimated travel: 7 days');
    expect(WorldStateSchema.parse(selected)).toBeDefined();
    store.getState().selectDestination({ destinationSystemId: 2 });
    expect(store.getState().world).toBe(selected);
    store.getState().selectDestination({ destinationSystemId: null });
    expect(store.getState().world!.selectedDestinationSystemId).toBeNull();
  });

  it('rejects current, unknown and malformed destinations without publishing state', () => {
    const store = create();
    const before = store.getState().world!;
    expect(() => store.getState().selectDestination({ destinationSystemId: 1 })).toThrow('Current system');
    expect(() => store.getState().selectDestination({ destinationSystemId: 999 })).toThrow('Unknown destination');
    expect(() => store.getState().selectDestination({ destinationSystemId: 1.5 })).toThrow();
    expect(store.getState().world).toBe(before);
  });

  it('returns an explicit unavailable estimate when either map position is missing', () => {
    const store = create();
    store.getState().selectDestination({ destinationSystemId: 2 });
    const world = store.getState().world!;
    const vessel = gameModule.catalog.getShipDefinition(1)!;
    const systems = gameModule.definition.systems.map(system =>
      system.id === 2 ? { ...system, mapPosition: null } : system
    );
    expect(quoteSelectedTravel(world, { systems, vessel, resourceIds: ['fuel'], rules })).toEqual({
      status: 'unavailable',
      destinationSystemId: 2,
      reason: 'map-geometry-unavailable',
    });
  });

  it('rejects malformed or undeclared rule estimates at the simulation boundary', () => {
    const store = create();
    store.getState().selectDestination({ destinationSystemId: 2 });
    const world = store.getState().world!;
    const vessel = gameModule.catalog.getShipDefinition(1)!;
    const environment = { systems: gameModule.definition.systems, vessel, resourceIds: ['fuel'] };
    expect(() =>
      quoteSelectedTravel(world, {
        ...environment,
        rules: {
          ...rules,
          estimateTravel: () => ({
            durationDays: Number.POSITIVE_INFINITY,
            advanceDays: 1,
            fuelResourceId: 'fuel',
            fuelUnits: 1,
          }),
        },
      })
    ).toThrow();
    expect(() =>
      quoteSelectedTravel(world, {
        ...environment,
        rules: {
          ...rules,
          estimateTravel: () => ({ durationDays: 1, advanceDays: 1, fuelResourceId: 'missing', fuelUnits: 1 }),
        },
      })
    ).toThrow('undeclared resource');
    expect(() =>
      quoteSelectedTravel(world, {
        ...environment,
        rules: {
          ...rules,
          estimateTravel: () => ({
            durationDays: 1,
            advanceDays: 1,
            fuelResourceId: 'fuel',
            fuelUnits: 1,
            extra: true,
          }),
        },
      })
    ).toThrow('Unrecognized key');
    expect(store.getState().world).toBe(world);
  });
});
