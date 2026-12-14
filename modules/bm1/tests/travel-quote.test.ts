/** S15 map selection against staged systems and source-backed route arithmetic. */
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { AppStoreProvider } from '@engine/app/app-store-context';
import { createGameModule } from '@engine/content/game-module';
import { MapReadout } from '@engine/features/travel/map-panel';
import { selectRouteView } from '@engine/features/travel/route-view';
import { quoteSelectedTravel } from '@engine/features/travel/travel-quote';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import { rules } from '../rules';

const gameModule = createGameModule(JSON.parse(readFileSync('modules/bm1/public/game/module.json', 'utf8')), rules);

describe('BM1 first map route', () => {
  it('selects Vulcan from Earth and quotes the recovered route', () => {
    const store = createAppStore(gameModule);
    store.getState().startGame('earth-officer');
    store.getState().selectDestination({ destinationSystemId: 12 });
    const world = store.getState().world!;
    const vessel = gameModule.catalog.getShipDefinition(selectPlayerEntity(world).definitionId)!;
    expect(
      quoteSelectedTravel(world, {
        systems: gameModule.definition.systems,
        vessel,
        resourceIds: gameModule.definition.resources.map(resource => resource.id),
        rules,
      })
    ).toEqual({
      status: 'estimated',
      destinationSystemId: 12,
      routeEvidence: 'verified',
      durationDays: 31.9,
      advanceDays: 31,
      fuelResourceId: 'antimatter',
      fuelUnits: 3,
    });
    expect(selectPlayerEntity(world).location.systemId).toBe(1);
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
    expect(html).toContain('Current system: Earth');
    expect(html).toContain('Selected destination: Vulcan');
    expect(html).toContain('Estimated travel: 31.9 days');
    expect(html).not.toContain('provisional map positions');
  });

  it('uses the recovered Manhattan duration and departure fuel formula when positions are known', () => {
    expect(
      rules.estimateTravel({
        routeKind: 'map',
        origin: { x: 10, y: 20 },
        destination: { x: 40, y: 60 },
        vessel: { fuelEfficiency: 2 },
      })
    ).toEqual({ durationDays: 14, advanceDays: 14, fuelResourceId: 'antimatter', fuelUnits: 2 });
  });
});
