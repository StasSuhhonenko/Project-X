/** Atomic system transition after the selected module approves a route. */
import { z } from 'zod';
import type { GameModuleDefinition, SystemDefinition } from '../../content/schemas/game-module';
import type { LifecycleDefinition } from '../../content/schemas/lifecycle-content';
import {
  TravelArrivalContextSchema,
  TravelArrivalResultSchema,
  type TravelArrivalResult,
} from './travel-rules';
import { CalendarDateSchema, type CalendarDate, type Position } from '../../simulation/model/entity-components';
import type { ProgressionDefinition } from '../../simulation/model/progression-state';
import { createSystemSpatialEntities } from '../../simulation/model/world-construction';
import { parseWorldState, selectPlayerEntity, type WorldState } from '../../simulation/model/world-state';
import { advanceConstruction, composeConstructionPresence } from '../../simulation/features/construction';
import { assessSelectedDeparture } from './departure-readiness';
import { effectiveStations } from '../../simulation/features/effective-stations';
import { resolveProgression } from '../../simulation/features/progression';
import type { TravelQuoteEnvironment } from './travel-quote';

export interface TravelEnvironment extends TravelQuoteEnvironment {
  readonly content?: GameModuleDefinition['content'] | undefined;
  readonly progression?: ProgressionDefinition | undefined;
  /** Calendar days in one major unit, validated by the selected module schema. */
  readonly daysPerMajor: number;
  readonly lifecycle?: LifecycleDefinition | undefined;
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
  return Object.freeze(CalendarDateSchema.parse({ major, minor }));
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
export function travelToSelectedDestination(world: WorldState, environment: TravelEnvironment): WorldState {
  const assessment = assessSelectedDeparture(world, environment);
  const { quote, fuelBalance: balance } = assessment;
  if (assessment.status !== 'ready' || !quote || quote.status !== 'estimated' || balance === null) return world;
  const player = selectPlayerEntity(world);
  const destination = environment.systems.find(system => system.id === quote.destinationSystemId);
  if (!destination) throw new Error('Approved destination disappeared.');

  const date = advanceCalendarDate(world.date, quote.advanceDays, environment.daysPerMajor);
  if (world.construction && !environment.content) throw Error('Construction travel requires selected content.');
  const constructionProgress = environment.content
    ? advanceConstruction(
        world,
        { rules: environment.rules, definition: { systems: environment.systems, content: environment.content } },
        quote.durationDays
      )
    : { construction: undefined, notices: [] };
  const spatial = createSystemSpatialEntities(
    {
      ...destination,
      stations: effectiveStations(destination, constructionProgress.construction, environment.rules.construction),
    },
    world.nextEntitySequence,
    environment.lifecycle,
    world.lifecycle,
    environment.content?.entityDefinitions
  );
  // Replacing the active-system entity set is one publication. Old NPCs and
  // target references leave together; IDs continue from the allocator.
  const progressed = resolveProgression(world, environment.rules, environment.progression, {
    kind: 'travel-departure',
    originSystemId: player.location.systemId,
    destinationSystemId: destination.id,
  });
  // After departure progression and before any entry draw (encounters follow
  // in system-visit initialization), matching a legacy arrival script that
  // runs before the destination frame's entry code.
  const arrival = resolveArrival(progressed, destination, spatial.planet.location.position, environment);
  const arrivedPlayer = {
    ...player,
    location: { systemId: destination.id, position: arrival.position, rotationDegrees: arrival.rotationDegrees },
    motion: { speedPerFrame: arrival.speedPerFrame, flightMode: arrival.flightMode },
    inventory: {
      ...player.inventory,
      resources: {
        ...player.inventory.resources,
        [quote.fuelResourceId]: balance - quote.fuelUnits,
      },
    },
  };
  return parseWorldState(
    composeConstructionPresence({
      ...progressed,
      ...(constructionProgress.construction
        ? { construction: constructionProgress.construction, constructionArrivalNotices: constructionProgress.notices }
        : {}),
      randomState: arrival.randomState,
      // The fuel debit above authorizes departure. Follow only live links with a
      // declared follow flag; arrival owns fresh placement and clears the order.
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
        ...world.lifecycle,
        stationSpawnSlots: spatial.stationSpawnSlots,
        activeStationVisit: spatial.activeStationVisit,
      },
      entities: [arrivedPlayer, spatial.planet, ...spatial.stations],
    })
  );
}
