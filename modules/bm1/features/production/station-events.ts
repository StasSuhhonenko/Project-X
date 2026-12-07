import type { ArrivalFacts } from '@engine/features/production/production-rules';
import { nextRandomInteger } from '@engine/random/seeded-random';
import { constructionDestinationNames } from '../construction/construction-rules';
import { sameStationRef, type ArrivalPass } from './arrival-pass';

/** Complete surviving sites in record order, then settle each site's income. */
export function settleStationEvents(facts: ArrivalFacts, pass: ArrivalPass): ArrivalPass {
  if (!pass.completions.length) return pass;
  const effects = [...pass.effects];
  let { randomState, latinum, oreYield } = pass;

  // Later completions overwrite ore, so record order is observable.
  for (const { rowRef, structureId, systemId, populationDelta, strengthDelta } of pass.completions) {
    if (!pass.stations.some(station => sameStationRef(station.rowRef, rowRef))) continue;
    const system = constructionDestinationNames[systemId] ?? facts.systems.find(row => row.systemId === systemId)?.name;
    if (system === undefined) throw Error('Station completion requires a system name.');
    effects.push(
      { kind: 'completeStation', rowRef, populationDelta, strengthDelta },
      {
        kind: 'notice',
        notice: {
          code: 'population-increased',
          message: `Population has increased on the planet ${system} by ${populationDelta} billion.`,
        },
      },
      {
        kind: 'notice',
        notice: {
          code: 'strength-increased',
          message: `Strength has increased on the planet ${system} by ${strengthDelta}.`,
        },
      }
    );

    oreYield = 0;
    if (structureId === 78) {
      // The legacy lookup indexes the planet table by structure type. The missing
      // row makes the asteroid test false, so Ore Stations always draw below five.
      const draw = nextRandomInteger(randomState, 5);
      randomState = draw.state;
      oreYield = draw.value;
    }
    effects.push({ kind: 'setOreYield', tons: oreYield });

    if (structureId === 75 || structureId === 77) {
      const draw = nextRandomInteger(randomState, 20);
      randomState = draw.state;
      latinum += draw.value;
    }
  }
  return { ...pass, effects, randomState, latinum, oreYield };
}
