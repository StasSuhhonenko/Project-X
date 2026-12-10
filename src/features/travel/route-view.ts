/** Neutral map facts and simulation-owned departure readiness. */
import type { AppStoreState } from '../../app/app-store';
import type { GameModule } from '../../content/game-module';
import type { SystemDefinition } from '../../content/schemas/game-module';
import { devFreeze } from '../../simulation/dev-checks';
import { selectPlayerEntity } from '../../simulation/model/world-state';
import { selectGovernmentCensus } from '../governments/governments';
import { assessSelectedDeparture, type DepartureStatus } from './departure-readiness';
import { quoteSelectedTravel, type TravelQuote } from './travel-quote';

interface DestinationView {
  readonly systemId: number;
  readonly name: string;
  readonly mapPosition: SystemDefinition['mapPosition'];
  readonly quote: TravelQuote | null;
}

export type RoutePhase = 'ready' | 'loading' | 'arriving';
export type RouteErrorKind = 'departure' | 'assets' | 'view';

export interface RouteView {
  readonly systemId: number;
  readonly currentSystemName: string;
  readonly destinations: readonly DestinationView[];
  readonly destinationSystemId: number | null;
  readonly destinationName: string | null;
  readonly quote: TravelQuote | null;
  readonly fuelBalance: number | null;
  readonly fuelLabel: string | null;
  readonly departureStatus: DepartureStatus;
  readonly governments?: readonly Readonly<{
    systemId: number;
    governmentId: number | null;
    opposingGovernmentId: number | null;
    classificationId: number | null;
    standing: number | null;
    populationBillions: number | null;
    strength: number | null;
  }>[];
}

/** Cache only route-relevant inputs; world ticks never publish new map facts. */
const caches = new WeakMap<GameModule, { quoteKey: string; key: string; view: RouteView }>();
export function selectRouteView(state: AppStoreState, gameModule: GameModule): RouteView | null {
  const world = state.world;
  if (state.screen !== 'game' || !world || world.status !== 'active') return null;
  const player = selectPlayerEntity(world);
  const quoteKey = JSON.stringify([player.location.systemId, player.definitionId, world.selectedDestinationSystemId]);
  const cached = caches.get(gameModule);
  const vessel = gameModule.catalog.getShipDefinition(player.definitionId);
  const current = gameModule.definition.systems.find(system => system.id === player.location.systemId);
  if (!vessel || !current) throw new Error('Active route definitions are unavailable.');
  const environment = {
    systems: gameModule.definition.systems,
    vessel,
    rules: gameModule.rules,
    resourceIds: gameModule.definition.resources.map(resource => resource.id),
    daysPerMajor: gameModule.definition.calendar.daysPerMajor,
  };
  const quote = cached?.quoteKey === quoteKey ? cached.view.quote : quoteSelectedTravel(world, environment);
  const fuelBalance = quote?.status === 'estimated' ? (player.inventory.resources[quote.fuelResourceId] ?? null) : null;
  const key = JSON.stringify([
    quoteKey,
    player.condition.repairing,
    fuelBalance,
    world.governments,
    world.production?.population,
    world.lifecycle.systemStanding,
    world.lifecycle.systemStrength,
  ]);
  if (cached?.key === key) return cached.view;
  const departureStatus = assessSelectedDeparture(world, environment).status;
  const view: RouteView = devFreeze({
    ...(gameModule.rules.governments
      ? {
          governments: devFreeze(
            selectGovernmentCensus(world, gameModule).map(row => {
              // Entry creates the population record. Colour can be written independently.
              const population = world.production?.population.find(entry => entry.systemId === row.systemId);
              return devFreeze({
                ...row,
                populationBillions: population?.populationBillions ?? null,
                strength: population
                  ? (world.lifecycle.systemStrength.find(entry => entry.systemId === row.systemId)?.value ?? null)
                  : null,
              });
            })
          ),
        }
      : {}),
    systemId: current.id,
    currentSystemName: current.name,
    destinations: devFreeze(
      gameModule.definition.systems.map(system =>
        devFreeze({
          systemId: system.id,
          name: system.name,
          mapPosition: system.mapPosition ? devFreeze({ ...system.mapPosition }) : null,
          quote:
            system.id === current.id
              ? null
              : system.id === world.selectedDestinationSystemId
                ? quote
                : quoteSelectedTravel({ ...world, selectedDestinationSystemId: system.id }, environment),
        })
      )
    ),
    destinationSystemId: world.selectedDestinationSystemId,
    destinationName:
      gameModule.definition.systems.find(system => system.id === world.selectedDestinationSystemId)?.name ?? null,
    quote,
    fuelBalance,
    fuelLabel:
      quote?.status === 'estimated'
        ? (gameModule.definition.resources.find(resource => resource.id === quote.fuelResourceId)?.label ??
          quote.fuelResourceId)
        : null,
    departureStatus,
  });
  caches.set(gameModule, { quoteKey, key, view });
  return view;
}
