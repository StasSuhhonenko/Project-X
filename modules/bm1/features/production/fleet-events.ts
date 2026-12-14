import { SystemDefinitionSchema } from '@engine/content/schemas/game-module';
import type { ArrivalEffect, ArrivalFacts } from '@engine/features/production/production-rules';
import { nextRandomInteger } from '@engine/random/seeded-random';
import moduleData from '../../public/game/module.json';
import { constructionDestinationNames } from '../construction/construction-rules';
import { FLEET_PATROL_MISSION_ID, FLEET_TRADE_MISSION_ID } from '../fleet/fleet-order-rules';
import { governments } from '../governments/government-rules';
import type { ArrivalPass } from './arrival-pass';

/** The original keeps a ship only while its latinum balance is above this many bars. */
const MAINTENANCE_THRESHOLD_BARS = 20;
/** Fleet missions pick a destination from systems 1 to 50, supported or not. */
const MISSION_DESTINATION_COUNT = 50;
// Reuse authored content rather than maintaining another population/government table.
const authoredSystems = SystemDefinitionSchema.array().readonly().parse(moduleData.systems);

/** Classification observes earlier strength writes without changing eager strength.
 * Planet events keep their working strengths private, so project the ordered
 * writes here, including fleet battles earlier in the roster. */
function strengthAfterEffects(systemId: number, initial: number, effects: readonly ArrivalEffect[]): number {
  return effects.reduce((value, effect) => {
    if (effect.kind === 'setStrength' && effect.systemId === systemId) return effect.value;
    if (effect.kind === 'adjustStrength' && effect.systemId === systemId) return value + effect.amount;
    return value;
  }, initial);
}

/**
 * Each deployed fleet ship pays upkeep, faces danger in hostile systems, then
 * runs its trade or patrol mission, in roster order (Page-1-81455.as:148-223).
 *
 * A ship that defects or is destroyed has location 0 in the original, but its
 * mission roll still runs afterwards and can give it a new location. That
 * same-pass return is original behaviour and is kept. Only a ship whose final
 * location is 0 leaves the roster.
 *
 * Upkeep is only accrued here; the settlement step debits it after all ships.
 * Trade profit is credited at once, so it can keep a later ship from defecting.
 */
export function settleFleetEvents(facts: ArrivalFacts, pass: ArrivalPass): ArrivalPass {
  const deployed = facts.fleet.filter(ship => ship.systemId !== null);
  if (!deployed.length) return pass;
  const effects: ArrivalEffect[] = [...pass.effects];
  const supported = new Set(facts.systems.map(system => system.systemId));
  const initialized = new Set(facts.systems.filter(system => system.entered).map(system => system.systemId));
  let { randomState, maintenance } = pass;
  // Live balance: the opening balance plus credits already made in this pass.
  // Station and empire income is accrued separately and credited later.
  let latinum = effects.reduce(
    (balance, effect) =>
      effect.kind === 'adjustResource' && effect.resourceId === 'latinum' ? balance + effect.amount : balance,
    facts.resources.latinum ?? 0
  );
  const draw = (bound: number) => {
    const result = nextRandomInteger(randomState, bound);
    randomState = result.state;
    return result.value;
  };
  const label = (systemId: number) =>
    constructionDestinationNames[systemId] ?? facts.systems.find(system => system.systemId === systemId)?.name;
  const notify = (code: string, message: string) => effects.push({ kind: 'notice', notice: { code, message } });

  // A loop keeps the shared random stream and live balance in roster order.
  for (const ship of deployed) {
    const start = ship.systemId!;
    // 0 stands for the original's "gone" location (defected or destroyed).
    let location = start;

    if (latinum > MAINTENANCE_THRESHOLD_BARS) {
      maintenance += ship.maintenanceCost * facts.advanceDays;
    } else {
      notify(
        'fleet-defected',
        `The ${ship.name} in the ${label(location)} system has defected due to lack of maintenance.`
      );
      location = 0;
    }

    // Missing standing is not zero: the original's undefined comparison is false.
    const standing = facts.standingAt.find(entry => entry.systemId === location)?.value;
    if (location !== 0 && standing !== undefined && standing < 0) {
      const system = label(location);
      if (draw(10) === 1)
        notify('fleet-damaged', `The ${ship.name} in the ${system} system was attacked and sustained minor damage.`);
      if (draw(10) === 1) {
        notify(
          'fleet-victory',
          `The ${ship.name} in the ${system} system engaged and destroyed an enemy vessel there.`
        );
        const census = pass.stations.filter(station => station.systemId === location).length;
        if (census === 0) {
          const loss = draw(20);
          // The original subtracts from an unset strength too; the port has no
          // such scope to change, but the draw is still consumed.
          if (facts.systems.find(system => system.systemId === location)?.strength !== null)
            effects.push({ kind: 'adjustStrength', systemId: location, amount: -loss });
        }
      }
      if (draw(40) === 1) {
        notify('fleet-destroyed', `The ${ship.name} in the ${system} system was destroyed by an enemy vessel.`);
        location = 0;
      }
    }

    if (ship.missionId === FLEET_TRADE_MISSION_ID && draw(10) === 1) {
      // Flash random(0) returns 0. The port's helper needs a positive bound, so a
      // zero-capacity hull advances the stream once and earns nothing.
      const base = ship.cargoCapacity > 0 ? draw(ship.cargoCapacity) : draw(1);
      const profit = base * (draw(10) + 1);
      latinum += profit;
      effects.push({ kind: 'adjustResource', resourceId: 'latinum', amount: profit });
      const destination = draw(MISSION_DESTINATION_COUNT) + 1;
      // Unsupported systems are still reported, but the
      // ship keeps its previous location because the port cannot place it there.
      if (supported.has(destination)) location = destination;
      notify(
        'fleet-trade',
        `The ${ship.name} reports profit of ${profit} bars of latinum from a trade mission to the ${label(destination)} system.`
      );
    }
    if (ship.missionId === FLEET_PATROL_MISSION_ID && draw(10) === 1) {
      const destination = draw(MISSION_DESTINATION_COUNT) + 1;
      if (supported.has(destination)) location = destination;
      if (supported.has(destination) && !initialized.has(destination)) {
        const authored = authoredSystems.find(system => system.id === destination);
        const current = facts.systems.find(system => system.systemId === destination)!;
        if (!authored || current.strength === null) throw Error('Patrol discovery requires authored system facts.');
        const strength = strengthAfterEffects(destination, current.strength, effects);
        const pair = { governmentId: authored.governmentId, opposingGovernmentId: authored.opposingGovernmentId };
        effects.push(
          { kind: 'initializePopulation', systemId: destination },
          {
            kind: 'assignGovernment',
            assignment: {
              systemId: destination,
              ...pair,
              classificationId: governments.classifyEntry({
                systemId: destination,
                ...pair,
                populationBillions: authored.initialPopulationBillions,
                strength,
                standing: facts.standingAt.find(entry => entry.systemId === destination)?.value ?? null,
              }),
            },
          }
        );
        initialized.add(destination);
      }
      notify('fleet-patrol', `The ${ship.name} reports it is currently exploring the ${label(destination)} system.`);
    }

    if (location === 0) effects.push({ kind: 'removeShip', shipId: ship.shipId });
    if (location !== 0 && location !== start)
      effects.push({ kind: 'relocateShip', shipId: ship.shipId, systemId: location });
  }
  return { ...pass, effects, randomState, maintenance };
}
