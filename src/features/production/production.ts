import { isBuildableStructure } from '../../content/construction-eligibility';
import type { GameModule } from '../../content/game-module';
import type { LifecycleDefinition } from '../../content/schemas/lifecycle-content';
import type { GameRules } from '../../simulation/contracts/game-rules';
import { devFreeze } from '../../simulation/dev-checks';
import {
  advancePendingStation,
  appendGeneratedStation,
  completeConstructionStation,
  prepareConstructionAdvance,
} from '../../simulation/features/construction';
import { resolveStationMembershipSettlement } from '../../simulation/features/station-membership';
import { destroyConstructedStations } from '../../simulation/model/construction-state';
import { ResourceBalancesSchema, type UnsequencedNotice } from '../../simulation/model/entity-components';
import { updateTravelFleetLocation } from '../../simulation/model/fleet-state';
import { applyStrengthUpdate, isStationPresent } from '../../simulation/model/lifecycle-state';
import { selectPlayerEntity, type WorldState } from '../../simulation/model/world-state';
import { assignSystemGovernments, selectGovernmentCensus } from '../governments/governments';
import {
  ArrivalOutcomeSchema,
  type ArrivalEffect,
  type ArrivalFacts,
  type ArrivalStationRef,
} from './production-rules';
import { applyPopulationUpdate, ProductionStateSchema } from './production-state';

type Environment = {
  readonly rules: GameRules;
  readonly definition: Pick<GameModule['definition'], 'systems' | 'content' | 'governments'>;
  readonly lifecycle?: LifecycleDefinition | undefined;
};

/** Entry and remote discovery establish population once; neither resets saved changes. */
export function initializePopulation(world: WorldState, game: Environment, systemId: number): WorldState {
  if (!game.rules.production) return world;
  const system = game.definition.systems.find(row => row.id === systemId);
  if (!system) throw Error('Population initialization requires a declared system.');
  if (world.production?.population.some(entry => entry.systemId === systemId)) return world;
  return {
    ...world,
    production: ProductionStateSchema.parse({
      population: [
        ...(world.production?.population ?? []),
        { systemId, populationBillions: system.initialPopulationBillions },
      ],
      oreYield: world.production?.oreYield ?? 0,
    }),
  };
}

export function selectPopulation(
  world: Pick<WorldState, 'production'>,
  system: Readonly<{ id: number; initialPopulationBillions: number }>
): number {
  return (
    world.production?.population.find(entry => entry.systemId === system.id)?.populationBillions ??
    system.initialPopulationBillions
  );
}

/** Work on a detached world. The caller publishes only after destination entry validates. */
export function settleProductionArrival(
  world: WorldState,
  game: Environment,
  trip: Pick<ArrivalFacts, 'originSystemId' | 'destinationSystemId' | 'durationDays' | 'advanceDays'>
): WorldState {
  const policy = game.rules.production;
  const initialProduction = world.production;
  if (!policy) return world;
  if (!initialProduction) throw Error('Production arrival requires initialized state.');
  const { systems, content, governments } = game.definition;
  const { lifecycle } = game;
  const prepared = prepareConstructionAdvance(world, game, trip.durationDays);
  const completionFacts = prepared.ready.map(station => {
    const structure = content.entityDefinitions.find(row => row.id === station.structureDefinitionId);
    if (!isBuildableStructure(structure)) throw Error('Production completion lacks a buildable structure.');
    return devFreeze({
      stationId: station.id,
      structureId: structure.id,
      systemId: station.systemId,
      name: station.name,
      populationDelta: structure.populationChangeBillions,
      strengthDelta: structure.planetStrengthChange,
    });
  });
  const stations: ArrivalFacts['stations'] = devFreeze([
    ...(lifecycle?.stationRecords ?? []).flatMap(record => {
      if (!isStationPresent(record, world.lifecycle)) return [];
      const placement = systems
        .find(row => row.id === record.homeSystemId)
        ?.stations.find(row => row.id === record.stationPlacementId);
      if (!placement) throw Error('Production station has no authored placement.');
      const group = lifecycle?.mutableStationRecordIds.includes(record.id)
        ? resolveStationMembershipSettlement(
            record.id,
            world.lifecycle.stationMembershipOverrides,
            lifecycle,
            game.rules
          )
            .updates.filter(update => !update.present)
            .map(update => update.stationRecordId)
            .sort()
        : [record.id];
      return [
        devFreeze({
          rowRef: devFreeze({ kind: 'authored' as const, id: record.id }),
          systemId: record.homeSystemId,
          name: placement.name,
          destructionGroup: 'authored:' + group.join(','),
        }),
      ];
    }),
    ...(world.construction?.stations ?? [])
      .filter(row => row.phase.kind !== 'destroyed')
      .map(record =>
        devFreeze({
          rowRef: devFreeze({ kind: 'constructed' as const, id: record.id }),
          systemId: record.systemId,
          name: record.name,
          destructionGroup: 'constructed:' + record.id,
        })
      ),
  ]);
  const player = selectPlayerEntity(world);
  const governmentCensus = selectGovernmentCensus(world, game);
  const outcome = ArrivalOutcomeSchema.parse(
    policy.settleArrival(
      devFreeze({
        ...trip,
        randomState: world.randomState,
        oreYield: initialProduction.oreYield,
        resources: devFreeze({ ...player.inventory.resources }),
        systems: devFreeze(
          systems.map(system =>
            devFreeze({
              name: system.name,
              entered: initialProduction.population.some(row => row.systemId === system.id),
              populationBillions:
                initialProduction.population.find(row => row.systemId === system.id)?.populationBillions ?? null,
              strength: world.lifecycle.systemStrength.find(row => row.systemId === system.id)?.value ?? null,
              ...governmentCensus.find(row => row.systemId === system.id)!,
            })
          )
        ),
        governmentCensus,
        governments: devFreeze(governments.map(({ id, name }) => devFreeze({ id, name }))),
        playerGovernmentName: player.identity?.governmentName ?? null,
        structures: devFreeze(
          content.entityDefinitions.filter(isBuildableStructure).map(structure =>
            devFreeze({
              id: structure.id,
              constructionScale: structure.constructionScale,
              populationChangeBillions: structure.populationChangeBillions,
              planetStrengthChange: structure.planetStrengthChange,
            })
          )
        ),
        stations,
        completions: devFreeze(completionFacts),
        fleet: devFreeze(
          (world.fleet?.ships ?? []).map(ship => {
            const hull = content.entityDefinitions.find(row => row.id === ship.definitionId);
            if (hull?.category !== 'ship') throw Error('Production fleet ship lacks a hull.');
            return devFreeze({
              shipId: ship.id,
              name: ship.name,
              systemId: ship.systemId,
              missionId: ship.missionId ?? null,
              maintenanceCost: hull.sizeClass,
              cargoCapacity: hull.cargoCapacity,
            });
          })
        ),
        standingAt: devFreeze(world.lifecycle.systemStanding.map(entry => devFreeze({ ...entry }))),
      })
    )
  );

  let candidate: WorldState = { ...world, ...(prepared.construction ? { construction: prepared.construction } : {}) };
  const generated = new Map<string, string>();
  // Sites allocated during this arrival are reachable only through their transient ref.
  const opening = new Set((world.construction?.stations ?? []).map(row => row.id));
  const ready = prepared.ready.map(station => station.id);
  const notices: UnsequencedNotice[] = [];
  let lastCompletion = -1;

  // Later effects read the detached result of earlier effects. Nothing is published here.
  for (const effect of outcome.effects) {
    switch (effect.kind) {
      case 'assignGovernment':
        candidate = assignSystemGovernments(candidate, game, [effect.assignment]);
        break;
      case 'initializePopulation':
        candidate = initializePopulation(candidate, game, effect.systemId);
        break;
      case 'setPopulation':
        candidate = {
          ...candidate,
          production: applyPopulationUpdate(candidate.production, effect.systemId, 'set', effect.value),
        };
        break;
      case 'adjustPopulation':
        candidate = {
          ...candidate,
          production: applyPopulationUpdate(candidate.production, effect.systemId, 'adjust', effect.amount),
        };
        break;
      case 'setStrength':
        candidate = {
          ...candidate,
          lifecycle: applyStrengthUpdate(candidate.lifecycle, effect.systemId, 'set', effect.value),
        };
        break;
      case 'adjustStrength':
        candidate = {
          ...candidate,
          lifecycle: applyStrengthUpdate(candidate.lifecycle, effect.systemId, 'adjust', effect.amount),
        };
        break;
      case 'generateStation': {
        if (generated.has(effect.ref)) throw Error('Generated station references must be unique.');
        const appended = generateArrivalStation(candidate, game, effect, prepared.increment);
        candidate = appended.world;
        generated.set(effect.ref, appended.id);
        if (appended.ready) ready.push(appended.id);
        break;
      }
      case 'completeStation': {
        const row = resolveStationRef(effect.rowRef, generated, opening);
        const completed = completeArrivalStation(candidate, game, row.id, effect, ready, lastCompletion);
        candidate = completed.world;
        lastCompletion = completed.index;
        notices.push(completed.notice);
        break;
      }
      case 'destroyStation':
        candidate = destroyArrivalStation(candidate, game, resolveStationRef(effect.rowRef, generated, opening));
        break;
      case 'setOreYield':
        candidate = {
          ...candidate,
          production: ProductionStateSchema.parse({ ...candidate.production, oreYield: effect.tons }),
        };
        break;
      case 'adjustResource':
        candidate = adjustArrivalResource(candidate, effect.resourceId, effect.amount);
        break;
      case 'relocateShip':
        if (!systems.some(system => system.id === effect.systemId))
          throw Error('Production destination is unavailable.');
        candidate = { ...candidate, fleet: updateTravelFleetLocation(candidate.fleet, effect.shipId, effect.systemId) };
        break;
      case 'removeShip':
        candidate = { ...candidate, fleet: updateTravelFleetLocation(candidate.fleet, effect.shipId, null) };
        break;
      case 'notice':
        notices.push(effect.notice);
        break;
    }
  }
  if (candidate.construction?.stations.some(row => ready.includes(row.id) && row.phase.kind === 'pending'))
    throw Error('Production must settle every surviving ready site.');
  return { ...candidate, randomState: outcome.randomState, arrivalNotices: devFreeze(notices) };
}

function resolveStationRef(
  ref: ArrivalStationRef,
  generated: ReadonlyMap<string, string>,
  opening: ReadonlySet<string>
) {
  if (ref.kind === 'authored') return ref;
  if (ref.kind === 'constructed') {
    if (!opening.has(ref.id)) throw Error('Constructed station references must predate the arrival.');
    return ref;
  }
  const id = generated.get(ref.ref);
  if (!id) throw Error('Generated station reference must follow its declaration.');
  return { kind: 'constructed' as const, id };
}

function generateArrivalStation(
  world: WorldState,
  game: Environment,
  effect: Extract<ArrivalEffect, { kind: 'generateStation' }>,
  increment: number
) {
  const { kind: _kind, systemId, ref: _ref, ...request } = effect;
  // A site needs an initialized population scope so completion can apply its
  // population changes, including in systems discovered by remote exploration.
  if (!world.production?.population.some(row => row.systemId === systemId))
    throw Error('Arrival-generated stations require an initialized system.');
  const appended = appendGeneratedStation(world, game, systemId, request);
  const station = appended.construction!.stations.at(-1)!;
  const advanced = advancePendingStation(station, increment);
  return {
    id: station.id,
    ready: advanced.ready,
    world: {
      ...appended,
      construction: {
        ...appended.construction!,
        stations: appended.construction!.stations.map(row => (row.id === station.id ? advanced.station : row)),
      },
    },
  };
}

function completeArrivalStation(
  world: WorldState,
  game: Environment,
  id: string,
  effect: Extract<ArrivalEffect, { kind: 'completeStation' }>,
  ready: readonly string[],
  lastCompletion: number
) {
  const construction = world.construction;
  const index = ready.indexOf(id);
  const station = construction?.stations.find(row => row.id === id);
  if (!construction || station?.phase.kind !== 'pending' || index <= lastCompletion)
    throw Error('Production completion requires a ready site in creation order.');
  const completed = completeConstructionStation(station, game);
  return {
    index,
    notice: completed.notice,
    world: {
      ...world,
      production: applyPopulationUpdate(world.production, station.systemId, 'adjust', effect.populationDelta),
      lifecycle: applyStrengthUpdate(world.lifecycle, station.systemId, 'adjust', effect.strengthDelta),
      construction: {
        ...construction,
        stations: construction.stations.map(row => (row.id === id ? completed.station : row)),
      },
    },
  };
}

function destroyArrivalStation(
  world: WorldState,
  game: Environment,
  ref: Exclude<ArrivalStationRef, { kind: 'generated' }>
): WorldState {
  if (ref.kind === 'constructed') {
    if (!world.construction?.stations.some(row => row.id === ref.id && row.phase.kind !== 'destroyed'))
      throw Error('Production destruction requires a present constructed station.');
    return { ...world, construction: destroyConstructedStations(world.construction, new Set([ref.id])) };
  }
  const lifecycle = game.lifecycle;
  const record = lifecycle?.stationRecords.find(row => row.id === ref.id);
  if (!lifecycle || !record || !isStationPresent(record, world.lifecycle))
    throw Error('Production destruction requires a present authored station.');
  return {
    ...world,
    lifecycle: {
      ...world.lifecycle,
      stationMembershipOverrides: resolveStationMembershipSettlement(
        ref.id,
        world.lifecycle.stationMembershipOverrides,
        lifecycle,
        game.rules
      ).overrides,
    },
  };
}

function adjustArrivalResource(world: WorldState, resourceId: string, amount: number): WorldState {
  const player = selectPlayerEntity(world);
  const resources = player.inventory.resources;
  if (!Object.hasOwn(resources, resourceId)) throw Error('Production resource is undeclared.');
  const updated = ResourceBalancesSchema.parse({ ...resources, [resourceId]: resources[resourceId]! + amount });
  return {
    ...world,
    entities: world.entities.map(entity =>
      entity === player ? { ...player, inventory: { ...player.inventory, resources: updated } } : entity
    ),
  };
}
