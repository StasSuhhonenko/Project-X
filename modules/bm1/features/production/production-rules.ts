import type { ArrivalFacts, ProductionRules } from '@engine/features/production/production-rules';
import { devFreeze } from '@engine/simulation/dev-checks';
import type { ArrivalPass } from './arrival-pass';
import { settleFleetEvents } from './fleet-events';
import { settlePlanetEvents } from './planet-events';
import { settleStationEvents } from './station-events';

function settlePayments(facts: ArrivalFacts, pass: ArrivalPass): ArrivalPass {
  const effects = [...pass.effects];
  if (pass.maintenance > 0) {
    const latinum = effects.reduce(
      (balance, effect) =>
        effect.kind === 'adjustResource' && effect.resourceId === 'latinum' ? balance + effect.amount : balance,
      facts.resources.latinum!
    );
    const collected = Math.min(pass.maintenance, latinum);
    effects.push(
      { kind: 'adjustResource', resourceId: 'latinum', amount: -collected },
      {
        kind: 'notice',
        notice: {
          code: 'fleet-maintenance',
          message: `Your fleet has cost you ${collected} bars of latinum in maintenance.`,
        },
      }
    );
  }
  if (pass.latinum > 0) {
    effects.push(
      { kind: 'adjustResource', resourceId: 'latinum', amount: pass.latinum },
      {
        kind: 'notice',
        notice: { code: 'empire-income', message: `Your empire has generated ${pass.latinum} bars of latinum.` },
      }
    );
  }
  if (pass.oreYield > 0) {
    effects.push(
      { kind: 'adjustResource', resourceId: 'deuranium', amount: pass.oreYield },
      {
        kind: 'notice',
        notice: {
          code: 'ore-income',
          message: `Your ore stations have processed  ${pass.oreYield} tons of deuranium.`,
        },
      }
    );
  }
  effects.push({ kind: 'notice', notice: { code: 'arrival-end', message: 'No other events have occured.' } });
  return { ...pass, effects };
}

export const production: ProductionRules = devFreeze<ProductionRules>({
  settleArrival(facts) {
    const initial: ArrivalPass = {
      randomState: facts.randomState,
      oreYield: facts.oreYield,
      latinum: 0,
      maintenance: 0,
      effects: [],
      stations: facts.stations,
      completions: facts.completions.map(({ stationId, ...row }) => ({
        ...row,
        rowRef: { kind: 'constructed', id: stationId },
      })),
    };
    const planets = settlePlanetEvents(facts, initial);
    const stations = settleStationEvents(facts, planets);
    const fleet = settleFleetEvents(facts, stations);
    const settled = settlePayments(facts, fleet);
    return { effects: settled.effects, randomState: settled.randomState };
  },
});
