import type { ColonisationDecision, GovernmentRules } from '@engine/features/governments/governments-rules';
import { nextRandomInteger } from '@engine/random/seeded-random';
import { generateStationRequest } from './generated-station';

/** Source Transport keeps failed teams as feedback only; no crew or experience is removed. */
export const colonise: NonNullable<GovernmentRules['colonise']> = facts => {
  if (
    !facts.overlapsPlanet ||
    facts.populationBillions > 0 ||
    facts.strength > 0 ||
    facts.deliveryDisposition === 'orbital'
  )
    return null;
  if (facts.classificationId === 5)
    return {
      notice:
        'You beam your colonization team to this barren, uninhabitable world and they die seconds later due to the lack of atmosphere. Your crew thinks you have lost your mind.',
      effects: [],
      randomState: facts.randomState,
    };
  if ((facts.experience['away-team'] ?? 0) < 100)
    return {
      notice:
        'You beam a colonization team to the surface of this unpopulated world and claim it. Unfortunately because of your lack of away team experience they die within days and the planet remains unpopulated.',
      effects: [],
      randomState: facts.randomState,
    };
  // Victory evaluation is deliberately deferred until its complete policy is implemented.
  const result: { notice: string; effects: ColonisationDecision['effects'][number][]; randomState: number } = {
    randomState: facts.randomState,
    notice:
      'You have just made claim to an uninhabited planet, congradulations. Be sure to leave a fleet here or build defense stations to protect it. You may now begin building a civilization here.',
    effects: [
      { kind: 'assignGovernment', assignment: { systemId: facts.systemId, governmentId: 16, classificationId: 3 } },
      { kind: 'setPopulation', value: 3 },
      { kind: 'setStrength', value: 500 },
      { kind: 'setStanding', value: 100 },
      { kind: 'progression', delta: { experience: {}, tallies: { pioneer: 20 } } },
    ],
  };
  const draw = (bound: number) => {
    const next = nextRandomInteger(result.randomState, bound);
    result.randomState = next.state;
    return next.value;
  };
  // Slot order matters: every flag adds its own award and attempts; the last claim wins.
  facts.technologyWeaponIds.forEach(technologyId => {
    const buyType = technologyId + 105;
    if (buyType < 151 || buyType > 164) return;
    const governmentId = technologyId - 45;
    const government = facts.governments.find(row => row.id === governmentId);
    if (!government) throw Error('Flag government must be declared.');
    result.notice = 'You have claimed this planet in the name of the ' + government.name + '.';
    result.effects.push(
      { kind: 'assignGovernment', assignment: { systemId: facts.systemId, governmentId, classificationId: 4 } },
      { kind: 'setPopulation', value: 3 },
      { kind: 'setStrength', value: 500 },
      { kind: 'setStanding', value: 100 },
      { kind: 'progression', delta: { experience: {}, tallies: { pioneer: 20 } } }
    );
    const attempts = draw(5) + 1;
    Array.from({ length: attempts }).forEach(() => {
      const request = generateStationRequest(draw, facts.structures);
      if (request) result.effects.push({ kind: 'generateStation', ...request });
    });
  });
  return result;
};
