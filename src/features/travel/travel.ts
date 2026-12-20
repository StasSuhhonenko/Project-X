/** Atomic system transition after the selected module approves a route. */
import { z } from 'zod';
import type { GameModuleDefinition, SystemDefinition } from '../../content/schemas/game-module';
import type { LifecycleDefinition } from '../../content/schemas/lifecycle-content';
import { devFreeze } from '../../simulation/dev-checks';
import { advanceConstruction, composeConstructionPresence } from '../../simulation/features/construction';
import { effectiveStations } from '../../simulation/features/effective-stations';
import { resolveProgression } from '../../simulation/features/progression';
import { CalendarDateSchema, type CalendarDate, type Position } from '../../simulation/model/entity-components';
import type { UnsequencedNotice } from '../../simulation/model/entity-components';
import { publishPlayerNotice } from '../../simulation/model/player-feedback';
import type { ProgressionDefinition } from '../../simulation/model/progression-state';
import { createSystemSpatialEntities } from '../../simulation/model/world-construction';
import { commitWorld } from '../../simulation/model/world-schema';
import { selectPlayerEntity, type WorldState } from '../../simulation/model/world-state';
import { createAsteroidsState } from '../asteroids/asteroids';
import { settleProductionArrival } from '../production/production';
import { assessSelectedDeparture } from './departure-readiness';
import { createLocalRouteState, resolveLocalRoute, selectLocalRouteObjects } from './local-routes';
import type { TravelQuoteEnvironment } from './travel-quote';
import { LocalRouteIntentSchema, type LocalRouteIntent, type TravelRequest } from './travel-request';
import { TravelArrivalContextSchema, TravelArrivalResultSchema, type TravelArrivalResult } from './travel-rules';

export interface TravelEnvironment extends TravelQuoteEnvironment {
  readonly content?: GameModuleDefinition['content'] | undefined;
  readonly governments?: GameModuleDefinition['governments'] | undefined;
  readonly progression?: ProgressionDefinition | undefined;
  /** Calendar days in one major unit, validated by the selected module schema. */
  readonly daysPerMajor: number;
  readonly lifecycle?: LifecycleDefinition | undefined;
}

declare const acceptedLocalRouteBrand: unique symbol;
export type AcceptedLocalRoute = Readonly<{ [acceptedLocalRouteBrand]: true }>;
const acceptedRoutes = new WeakMap<
  AcceptedLocalRoute,
  Readonly<{
    intent: LocalRouteIntent;
    destinationSystemId: number;
    playerEntityId: string;
    vesselDefinitionId: number;
    aperture: number | undefined;
  }>
>();
export type LocalRoutePreparation =
  | Readonly<{ kind: 'unavailable' }>
  | Readonly<{ kind: 'refused'; notice: UnsequencedNotice }>
  | Readonly<{ kind: 'accepted'; route: AcceptedLocalRoute }>;

/** Hold only aperture authorization while the live departure world keeps ticking. */
export function prepareLocalRoute(
  world: WorldState,
  environment: TravelQuoteEnvironment,
  input: LocalRouteIntent
): LocalRoutePreparation {
  const parsed = LocalRouteIntentSchema.safeParse(input);
  if (!parsed.success) return { kind: 'unavailable' };
  const intent = parsed.data;
  const decision = resolveLocalRoute(world, environment, intent);
  if (decision.kind !== 'route') return decision;
  if (assessSelectedDeparture(world, environment, intent).status !== 'ready') return { kind: 'unavailable' };
  const player = selectPlayerEntity(world);
  const aperture =
    intent.kind === 'object-release'
      ? selectLocalRouteObjects(world, environment.rules)?.find(row => row.object.id === intent.objectId)?.object
          .aperturePercent
      : undefined;
  const route = Object.freeze({}) as AcceptedLocalRoute;
  acceptedRoutes.set(route, {
    intent,
    destinationSystemId: decision.destinationSystemId,
    playerEntityId: player.id,
    vesselDefinitionId: player.definitionId,
    aperture,
  });
  return { kind: 'accepted', route };
}

/** Used for read-only quotes; a fabricated or expired handle provides no authority. */
export function acceptedLocalAperture(route: AcceptedLocalRoute | undefined): number | undefined {
  return route ? acceptedRoutes.get(route)?.aperture : undefined;
}

/** Normalize calendar carry for any nonnegative trip length. Minor is one-based. */
export function advanceCalendarDate(date: CalendarDate, days: number, daysPerMajor: number): CalendarDate {
  CalendarDateSchema.parse(date);
  z.number().int().nonnegative().parse(days);
  z.number().int().positive().parse(daysPerMajor);
  if (date.minor > daysPerMajor) throw new Error('Current date exceeds module calendar period.');
  const dayOffset = date.minor - 1 + days;
  const major = date.major + Math.floor(dayOffset / daysPerMajor);
  const minor = (dayOffset % daysPerMajor) + 1;
  return devFreeze(CalendarDateSchema.parse({ major, minor }));
}

/**
 * Resolve the player's re-entry: the module policy when present (it may draw
 * from the world stream and returns the advanced state), otherwise the
 * destination's authored static arrival with the stream untouched.
 */
function resolveArrival(
  world: WorldState,
  destination: SystemDefinition,
  planetPosition: Position,
  environment: TravelEnvironment
): TravelArrivalResult {
  const policy = environment.rules.createTravelArrival;
  if (!policy) return { ...destination.arrival, randomState: world.randomState };
  const context = TravelArrivalContextSchema.parse({
    destinationSystemId: destination.id,
    planetPosition,
    maximumSpeedPerFrame: environment.vessel.maximumSpeedPerFrame,
    cameraZoom: world.cameraZoom,
    randomState: world.randomState,
  });
  return TravelArrivalResultSchema.parse(policy(context));
}

/** Invalid/unavailable departure preserves the exact input world reference. */
export function travelToSelectedDestination(
  world: WorldState,
  environment: TravelEnvironment,
  request: TravelRequest = { kind: 'selected-map' },
  accepted?: AcceptedLocalRoute,
  preview = false
): WorldState {
  let aperture: number | undefined;
  if (request.kind !== 'selected-map') {
    const record = accepted ? acceptedRoutes.get(accepted) : undefined;
    if (accepted && !preview) acceptedRoutes.delete(accepted);
    const player = selectPlayerEntity(world);
    // Intents are flat records, so field-by-field equality identifies the same request.
    const sameIntent =
      record &&
      Object.keys(record.intent).length === Object.keys(request).length &&
      Object.entries(record.intent).every(([key, value]) => request[key as keyof typeof request] === value);
    if (
      accepted &&
      (!record ||
        !sameIntent ||
        record.playerEntityId !== player.id ||
        record.vesselDefinitionId !== player.definitionId)
    )
      return world;
    aperture = record?.aperture;
    const decision = resolveLocalRoute(world, environment, request, aperture);
    if (decision.kind === 'refused') return publishPlayerNotice(world, decision.notice);
    if (decision.kind !== 'route' || (record && record.destinationSystemId !== decision.destinationSystemId))
      return world;
  }
  const assessment = assessSelectedDeparture(world, environment, request, aperture);
  const { quote, fuelBalance: balance } = assessment;
  if (assessment.status !== 'ready' || !quote || quote.status !== 'estimated' || balance === null) return world;
  const player = selectPlayerEntity(world);
  const destination = environment.systems.find(system => system.id === quote.destinationSystemId);
  if (!destination) throw new Error('Approved destination disappeared.');

  const date = advanceCalendarDate(world.date, quote.advanceDays, environment.daysPerMajor);
  if (world.construction && !environment.content) throw Error('Construction travel requires selected content.');
  const constructionProgress =
    environment.content && !environment.rules.production
      ? advanceConstruction(
          world,
          { rules: environment.rules, definition: { systems: environment.systems, content: environment.content } },
          quote.durationDays
        )
      : { construction: undefined, notices: [] };
  const progressed = resolveProgression(world, environment.rules, environment.progression, {
    kind: 'travel-departure',
    originSystemId: player.location.systemId,
    destinationSystemId: destination.id,
  });
  let detached: WorldState = {
    ...progressed,
    ...(constructionProgress.construction
      ? { construction: constructionProgress.construction, arrivalNotices: constructionProgress.notices }
      : {}),
    // Follow only live links with a declared follow flag. Entry owns fresh placement.
    ...(world.fleet
      ? {
          fleet: {
            ...world.fleet,
            ships: world.fleet.ships.map(ship => {
              const link = world.fleet!.deployments.find(link => link.ownedShipId === ship.id);
              const follows =
                link &&
                environment.rules.fleet?.orders?.declaredOrders.some(
                  order => order.id === link.orderId && order.followsTravel
                );
              return follows ? { ...ship, systemId: destination.id } : ship;
            }),
            deployments: [],
          },
        }
      : {}),
    entities: progressed.entities.map(entity =>
      entity.id !== player.id
        ? entity
        : {
            ...player,
            inventory: {
              ...player.inventory,
              resources: { ...player.inventory.resources, [quote.fuelResourceId]: balance - quote.fuelUnits },
            },
          }
    ),
  };
  if (environment.rules.production) {
    if (!environment.content || !environment.governments)
      throw Error('Production travel requires selected content and governments.');
    detached = settleProductionArrival(
      detached,
      {
        definition: {
          systems: environment.systems,
          content: environment.content,
          governments: environment.governments,
        },
        rules: environment.rules,
        lifecycle: environment.lifecycle,
      },
      {
        originSystemId: player.location.systemId,
        destinationSystemId: destination.id,
        durationDays: quote.durationDays,
        advanceDays: quote.advanceDays,
      }
    );
  }
  const spatial = createSystemSpatialEntities(
    { ...destination, stations: effectiveStations(destination, detached.construction, environment.rules.construction) },
    detached.nextEntitySequence,
    environment.lifecycle,
    detached.lifecycle,
    environment.content?.entityDefinitions
  );
  const arrival = resolveArrival(detached, destination, spatial.planet.location.position, environment);
  const arrivedPlayer = {
    ...selectPlayerEntity(detached),
    location: { systemId: destination.id, position: arrival.position, rotationDegrees: arrival.rotationDegrees },
    motion: { speedPerFrame: arrival.speedPerFrame, flightMode: arrival.flightMode },
  };
  return commitWorld(
    composeConstructionPresence({
      ...detached,
      randomState: arrival.randomState,
      missions: null,
      date,
      projectiles: [],
      npcBeamEvents: [],
      actorDeathEvents: [],
      // Notices still pending for the system left behind are never posted.
      scheduledNotices: [],
      specialEffects: [],
      specialActorSlots: [null, ...spatial.stations.map(station => station.id)],
      // The detached arrival has not run the sole entry capture yet.
      entryActorSlotCount: 0,
      nextEntitySequence: spatial.nextEntitySequence,
      selectedTargetEntityId: null,
      selectedDestinationSystemId: null,
      lifecycle: {
        ...detached.lifecycle,
        stationSpawnSlots: spatial.stationSpawnSlots,
        activeStationVisit: spatial.activeStationVisit,
      },
      entities: [arrivedPlayer, spatial.planet, ...spatial.stations],
      ...(environment.rules.asteroids
        ? {
            asteroids: createAsteroidsState({
              ...world,
              entities: [arrivedPlayer, spatial.planet, ...spatial.stations],
            }),
          }
        : {}),
      ...(environment.rules.localRoutes
        ? { localRoutes: createLocalRouteState(world, destination.id, environment.rules, environment.systems)! }
        : {}),
    })
  );
}
