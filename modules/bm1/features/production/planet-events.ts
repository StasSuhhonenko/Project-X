import type { ArrivalFacts } from '@engine/features/production/production-rules';
import { nextRandomInteger } from '@engine/random/seeded-random';
import { constructionDestinationNames } from '../construction/construction-rules';
import { destroyedStationGroups, type ArrivalPass } from './arrival-pass';

/** Page-1-81455 runs attacks, evacuation and income in that order for each planet slot. */
export function settlePlanetEvents(facts: ArrivalFacts, pass: ArrivalPass): ArrivalPass {
  const systems = new Map(facts.systems.map(system => [system.systemId, system]));
  const effects = [...pass.effects];
  const destroyed = new Set(destroyedStationGroups(facts, effects));
  const days = Math.floor(facts.durationDays);
  let { randomState, latinum } = pass;
  const draw = (bound: number) => {
    const result = nextRandomInteger(randomState, bound);
    randomState = result.state;
    return result.value;
  };

  // Even missing planet rows consume the first draw. Station losses and
  // evacuation affect decisions later in this same pass.
  for (let systemId = 1; systemId <= 55; systemId++) {
    const attacked = draw(20) === 1;
    const system = systems.get(systemId);
    if (!system || system.populationBillions === null || system.populationBillions <= 0) continue;
    let population = system.populationBillions;

    const attacker = system.attackerName;
    if (attacked && attacker !== null) {
      const mapName = constructionDestinationNames[systemId] ?? system.name;
      effects.push({
        kind: 'notice',
        notice: { code: 'planet-attacked', message: `Reports coming in of an attack on ${mapName} by the ${attacker}.` },
      });
      for (const station of facts.stations) {
        if (station.systemId !== systemId || destroyed.has(station.destructionGroup) || draw(100) !== 1) continue;
        destroyed.add(station.destructionGroup);
        effects.push(
          { kind: 'destroyStation', rowRef: station.rowRef },
          {
            kind: 'notice',
            notice: {
              code: 'station-attack-destruction',
              message: `Reports coming in that station ${station.name} in the ${mapName} system has been destroyed by a ${attacker} attack fleet.`,
            },
          }
        );
      }
    }

    if (system.strength !== null && system.strength <= 0) {
      const evacuees = draw(2) + 1;
      population -= evacuees;
      effects.push(
        { kind: 'setStrength', systemId, value: 0 },
        { kind: 'adjustPopulation', systemId, amount: -evacuees },
        {
          kind: 'notice',
          notice: {
            code: 'planet-evacuation',
            message: `Reports coming in that ${evacuees} billion people have evacuated the planet ${system.name} due to lack of protection.`,
          },
        }
      );
    }

    if (system.playerGoverned && population > 0) latinum += (draw(30) + 20) * population * days;
  }
  return { ...pass, effects, randomState, latinum };
}
