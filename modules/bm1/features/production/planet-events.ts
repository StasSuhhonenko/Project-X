import type { ArrivalEffect, ArrivalFacts } from '@engine/features/production/production-rules';
import { nextRandomInteger } from '@engine/random/seeded-random';
import { withPlayerGovernmentName } from '../../world/government-names';
import { construction, constructionDestinationNames } from '../construction/construction-rules';
import { generateStationRequest } from '../governments/generated-station';
import type { ArrivalPass } from './arrival-pass';

/** Attacks, evacuation, emergence, collapse and income run in source slot order. */
export function settlePlanetEvents(facts: ArrivalFacts, pass: ArrivalPass): ArrivalPass {
  const systems = new Map(facts.systems.map(system => [system.systemId, { ...system }]));
  const census = new Map(facts.governmentCensus.map(row => [row.systemId, { ...row }]));
  const names = withPlayerGovernmentName(
    { governments: facts.governments },
    facts.playerGovernmentName === null ? null : { governmentName: facts.playerGovernmentName }
  ).governments;
  const governmentName = (id: number | null) => {
    const name = names.find(row => row.id === id)?.name;
    if (name === undefined) throw Error('Arrival government must be declared.');
    return name;
  };
  const effects: ArrivalEffect[] = [...pass.effects];
  let stations = [...pass.stations];
  const completions = [...pass.completions];
  const days = Math.floor(facts.durationDays);
  let { randomState, latinum } = pass;
  const draw = (bound: number) => {
    const result = nextRandomInteger(randomState, bound);
    randomState = result.state;
    return result.value;
  };
  const notify = (code: string, message: string) => effects.push({ kind: 'notice', notice: { code, message } });
  const destroy = (station: ArrivalPass['stations'][number]) => {
    effects.push({ kind: 'destroyStation', rowRef: station.rowRef });
    stations = stations.filter(row => row.destructionGroup !== station.destructionGroup);
  };

  // Sequential loops preserve the shared random stream and the ownership seen by later slots.
  for (let systemId = 1; systemId <= 55; systemId++) {
    const attacked = draw(20) === 1;
    const system = systems.get(systemId);
    if (!system) continue;
    const mapName = constructionDestinationNames[systemId] ?? system.name;
    let { populationBillions: population, strength, governmentId, opposingGovernmentId } = system;
    const assignGovernments = (local: number | null, opponent: number | null) => {
      governmentId = local;
      opposingGovernmentId = opponent;
      const government = census.get(systemId);
      if (!government) throw Error('Arrival system lacks a government census entry.');
      government.governmentId = local;
      government.opposingGovernmentId = opponent;
      system.governmentId = local;
      system.opposingGovernmentId = opponent;
      effects.push({
        kind: 'assignGovernment',
        assignment: { systemId, governmentId: local, opposingGovernmentId: opponent },
      });
    };
    const setPopulation = (value: number) => {
      population = value;
      system.populationBillions = value;
      effects.push({ kind: 'setPopulation', systemId, value });
    };
    const setStrength = (value: number) => {
      strength = value;
      system.strength = value;
      effects.push({ kind: 'setStrength', systemId, value });
    };

    if (attacked && population !== null && population > 0 && opposingGovernmentId !== null) {
      const attacker = governmentName(opposingGovernmentId);
      notify('planet-attacked', 'Reports coming in of an attack on ' + mapName + ' by the ' + attacker + '.');
      // A group removal suppresses alias draws later in the same authored census.
      for (const station of [...stations]) {
        if (station.systemId !== systemId || !stations.includes(station) || draw(100) !== 1) continue;
        destroy(station);
        notify(
          'station-attack-destruction',
          `Reports coming in that station ${station.name} in the ${mapName} system has been destroyed by a ${attacker} attack fleet.`
        );
      }
    }

    if (strength !== null && strength <= 0 && population !== null && population > 0) {
      setStrength(0);
      const evacuees = draw(2) + 1;
      population -= evacuees;
      system.populationBillions = population;
      effects.push({ kind: 'adjustPopulation', systemId, amount: -evacuees });
      notify(
        'planet-evacuation',
        `Reports coming in that ${evacuees} billion people have evacuated the planet ${system.name} due to lack of protection.`
      );
      if (system.classificationId !== 6 && population <= 0) {
        setPopulation(0);
        assignGovernments(null, null);
        notify('planet-uninhabited', 'Reports indicate the planet ' + mapName + ' is now completely uninhabited.');
      }
    }

    if (
      strength !== null &&
      strength <= 0 &&
      population !== null &&
      population <= 0 &&
      draw(100) === 1 &&
      system.classificationId !== 5 &&
      governmentId === null
    ) {
      setPopulation(2);
      setStrength(500);
      assignGovernments(draw(28) + 17, draw(44) + 1);
      const request = generateStationRequest(draw, facts.structures);
      if (request) {
        const ref = 'emergence-' + systemId;
        const rowRef = { kind: 'generated' as const, ref };
        effects.push({ kind: 'generateStation', systemId, ref, ...request });
        stations.push({ rowRef, systemId, name: request.name, destructionGroup: 'generated:' + ref });
        if (request.initialProgress + construction.travelProgress({ durationDays: facts.durationDays }) >= 0) {
          const structure = facts.structures.find(row => row.id === request.structureDefinitionId)!;
          completions.push({
            rowRef,
            structureId: structure.id,
            systemId,
            name: request.name,
            populationDelta: structure.populationChangeBillions,
            strengthDelta: structure.planetStrengthChange,
          });
        }
      }
      notify('government-emerged', `The ${governmentName(governmentId)} has risen on the planet ${mapName}.`);
      notify(
        'government-opponent',
        `The ${governmentName(opposingGovernmentId)} has declared war on the planet ${mapName}.`
      );
    }

    if (governmentId !== null && governmentId > 16 && draw(200) === 1) {
      const variant = draw(3);
      const name = governmentName(governmentId);
      const messages = [
        `The ${name} has been destroyed by the ${opposingGovernmentId ?? 0} on the planet ${mapName}.`,
        `The ${name} has collapsed as poverty and disease decimated its population on ${mapName}.`,
        `The ${name} leader has been assassinated on ${mapName}, resulting the governments collapse.`,
      ];
      notify('government-collapsed', messages[variant]!);
      [...stations]
        // Collapse preserves the original Sphere row, regardless of its current owner.
        .filter(
          row =>
            row.systemId === systemId && !(row.rowRef.kind === 'authored' && row.rowRef.id === 'bm1-station-record-001')
        )
        .forEach(station => {
          if (stations.includes(station)) destroy(station);
        });
      setPopulation(0);
      setStrength(0);
      assignGovernments(null, null);
    }

    if (system.classificationId !== 3 || population === null || population <= 0) continue;
    latinum += (draw(30) + 20) * population * days;
    for (let faction = 1; faction <= 11; faction++) {
      const members = [...census.values()].filter(
        row => row.systemId >= 1 && row.systemId <= 55 && row.governmentId === faction
      );
      // Flash Player 6 coerces absent standing to zero only in this arithmetic.
      // An empty group yields NaN, which fails the negative comparison without a draw.
      const sum = members.reduce((value, row) => value + (row.standing ?? 0), 0);
      if (!(Math.floor(sum / members.length) < 0) || draw(100) !== 1) continue;
      opposingGovernmentId = faction;
      system.opposingGovernmentId = faction;
      effects.push({ kind: 'assignGovernment', assignment: { systemId, opposingGovernmentId: faction } });
      notify('government-war', 'The ' + governmentName(faction) + ' has declared war on your planet ' + mapName + '.');
    }
  }
  return { ...pass, effects, randomState, latinum, stations, completions };
}
