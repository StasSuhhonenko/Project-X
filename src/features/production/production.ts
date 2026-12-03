import { isBuildableStructure } from '../../content/construction-eligibility';
import type { GameModule } from '../../content/game-module';
import type { LifecycleDefinition } from '../../content/schemas/lifecycle-content';
import type { GameRules } from '../../simulation/contracts/game-rules';
import { completeConstructionStation, prepareConstructionAdvance } from '../../simulation/features/construction';
import { resolveStationMembershipSettlement } from '../../simulation/features/station-membership';
import { destroyConstructedStations } from '../../simulation/model/construction-state';
import { ResourceBalancesSchema, type UnsequencedNotice } from '../../simulation/model/entity-components';
import { updateTravelFleetLocation } from '../../simulation/model/fleet-state';
import { applyStrengthUpdate, isStationPresent } from '../../simulation/model/lifecycle-state';
import { selectPlayerEntity, type WorldState } from '../../simulation/model/world-state';
import { ArrivalOutcomeSchema, type ArrivalFacts } from './production-rules';
import { ProductionStateSchema } from './production-state';

type Environment = {
  readonly rules: GameRules;
  readonly definition: Pick<GameModule['definition'], 'systems' | 'content' | 'governments'>;
  readonly lifecycle?: LifecycleDefinition | undefined;
};

/** Entry alone establishes the mutable population scope. Restore bypasses entry. */
export function enterProductionSystem(world: WorldState, game: GameModule): WorldState {
  if (!game.rules.production) return world;
  const systemId = selectPlayerEntity(world).location.systemId;
  if (world.production?.population.some(entry => entry.systemId === systemId)) return world;
  const system = game.definition.systems.find(row => row.id === systemId);
  if (!system) throw Error('Production entry requires a declared system.');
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
    return Object.freeze({
      stationId: station.id,
      structureId: structure.id,
      systemId: station.systemId,
      name: station.name,
      populationDelta: structure.populationChangeBillions,
      strengthDelta: structure.planetStrengthChange,
    });
  });
  const stations: ArrivalFacts['stations'] = Object.freeze([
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
        Object.freeze({
          rowRef: Object.freeze({ kind: 'authored' as const, id: record.id }),
          systemId: record.homeSystemId,
          name: placement.name,
          destructionGroup: 'authored:' + group.join(','),
        }),
      ];
    }),
    ...(world.construction?.stations ?? [])
      .filter(row => row.phase.kind !== 'destroyed')
      .map(record =>
        Object.freeze({
          rowRef: Object.freeze({ kind: 'constructed' as const, id: record.id }),
          systemId: record.systemId,
          name: record.name,
          destructionGroup: 'constructed:' + record.id,
        })
      ),
  ]);
  const player = selectPlayerEntity(world);
  const outcome = ArrivalOutcomeSchema.parse(
    policy.settleArrival(
      Object.freeze({
        ...trip,
        randomState: world.randomState,
        oreYield: initialProduction.oreYield,
        resources: Object.freeze({ ...player.inventory.resources }),
        systems: Object.freeze(
          systems.map(system =>
            Object.freeze({
              systemId: system.id,
              name: system.name,
              populationBillions:
                initialProduction.population.find(row => row.systemId === system.id)?.populationBillions ?? null,
              strength: world.lifecycle.systemStrength.find(row => row.systemId === system.id)?.value ?? null,
              attackerName: governments.find(row => row.id === system.opposingGovernmentId)?.name ?? null,
              playerGoverned: system.governmentId === policy.playerGovernmentId,
            })
          )
        ),
        stations,
        completions: Object.freeze(completionFacts),
        fleet: Object.freeze(
          (world.fleet?.ships ?? []).map(ship => {
            const hull = content.entityDefinitions.find(row => row.id === ship.definitionId);
            if (hull?.category !== 'ship') throw Error('Production fleet ship lacks a hull.');
            return Object.freeze({
              shipId: ship.id,
              name: ship.name,
              systemId: ship.systemId,
              missionId: ship.missionId ?? null,
              maintenanceCost: hull.sizeClass,
              cargoCapacity: hull.cargoCapacity,
            });
          })
        ),
        standingAt: Object.freeze(world.lifecycle.systemStanding.map(entry => Object.freeze({ ...entry }))),
      })
    )
  );

  let production = initialProduction;
  let construction = prepared.construction;
  let fleet = world.fleet;
  let currentLifecycle = world.lifecycle;
  let resources = player.inventory.resources;
  const notices: UnsequencedNotice[] = [];
  let lastCompletion = -1;

  const adjustPopulation = (systemId: number, amount: number) => {
    if (!production.population.some(row => row.systemId === systemId))
      throw Error('Population adjustment requires an entered system.');
    production = ProductionStateSchema.parse({
      ...production,
      population: production.population.map(row =>
        row.systemId === systemId ? { ...row, populationBillions: row.populationBillions + amount } : row
      ),
    });
  };
  // Later or dependent effects must see the result of earlier effects.
  for (const effect of outcome.effects) {
    switch (effect.kind) {
      case 'completeStation': {
        const index = prepared.ready.findIndex(row => row.id === effect.stationId);
        const station = construction?.stations.find(row => row.id === effect.stationId);
        if (!construction || station?.phase.kind !== 'pending' || index <= lastCompletion)
          throw Error('Production completion requires a ready site in creation order.');
        const completed = completeConstructionStation(station, game);
        adjustPopulation(station.systemId, effect.populationDelta);
        currentLifecycle = applyStrengthUpdate(currentLifecycle, station.systemId, 'adjust', effect.strengthDelta);
        construction = {
          ...construction,
          stations: construction.stations.map(row => row === station ? completed.station : row),
        };
        notices.push(completed.notice);
        lastCompletion = index;
        break;
      }
      case 'adjustPopulation':
        adjustPopulation(effect.systemId, effect.amount);
        break;
      case 'setStrength':
        currentLifecycle = applyStrengthUpdate(currentLifecycle, effect.systemId, 'set', effect.value);
        break;
      case 'adjustStrength':
        currentLifecycle = applyStrengthUpdate(currentLifecycle, effect.systemId, 'adjust', effect.amount);
        break;
      case 'destroyStation': {
        const { id, kind } = effect.rowRef;
        if (kind === 'constructed') {
          if (!construction?.stations.some(row => row.id === id && row.phase.kind !== 'destroyed'))
            throw Error('Production destruction requires a present constructed station.');
          construction = destroyConstructedStations(construction, new Set([id]));
          break;
        }
        const record = lifecycle?.stationRecords.find(row => row.id === id);
        if (!lifecycle || !record || !isStationPresent(record, currentLifecycle))
          throw Error('Production destruction requires a present authored station.');
        currentLifecycle = {
          ...currentLifecycle,
          stationMembershipOverrides: resolveStationMembershipSettlement(
            id,
            currentLifecycle.stationMembershipOverrides,
            lifecycle,
            game.rules
          ).overrides,
        };
        break;
      }
      case 'setOreYield':
        production = ProductionStateSchema.parse({ ...production, oreYield: effect.tons });
        break;
      case 'adjustResource':
        if (!Object.hasOwn(resources, effect.resourceId)) throw Error('Production resource is undeclared.');
        resources = ResourceBalancesSchema.parse({
          ...resources,
          [effect.resourceId]: resources[effect.resourceId]! + effect.amount,
        });
        break;
      case 'relocateShip':
        if (!systems.some(system => system.id === effect.systemId))
          throw Error('Production destination is unavailable.');
        fleet = updateTravelFleetLocation(fleet, effect.shipId, effect.systemId);
        break;
      case 'removeShip':
        fleet = updateTravelFleetLocation(fleet, effect.shipId, null);
        break;
      case 'notice':
        notices.push(effect.notice);
        break;
    }
  }
  if (
    prepared.ready.some(candidate =>
      construction?.stations.some(row => row.id === candidate.id && row.phase.kind === 'pending')
    )
  )
    throw Error('Production must settle every surviving ready site.');
  return {
    ...world,
    ...(construction ? { construction } : {}),
    ...(fleet ? { fleet } : {}),
    production,
    lifecycle: currentLifecycle,
    randomState: outcome.randomState,
    arrivalNotices: Object.freeze(notices),
    entities: world.entities.map(entity =>
      entity === player ? { ...player, inventory: { ...player.inventory, resources } } : entity
    ),
  };
}
