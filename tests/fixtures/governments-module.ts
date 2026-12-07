/** Independent survey jurisdictions classify inspection status, never map colours. */
import { createGameModule } from '../../src/content/game-module';
import type { GovernmentRules } from '../../src/features/governments/governments-rules';
import { createConstructionFixture } from './construction-module';

export const surveyGovernments: GovernmentRules = {
  classificationIds: [101, 202],
  additionalSystems: [{ id: 73, governmentId: 71, opposingGovernmentId: null }],
  classifyEntry: facts => (facts.strength > 30 ? 101 : 202),
  crown: facts => {
    if ((facts.standing.find(row => row.systemId === facts.systemId)?.value ?? 0) < 8) return null;
    return {
      assignment: { systemId: facts.systemId, governmentId: 71, classificationId: 202 },
      standing: { systemId: facts.systemId, value: 9 },
      progression: { experience: {}, tallies: { journeys: 2 } },
      notice: 'Survey charter ratified.',
    };
  },
  victory: facts => {
    if (!facts.systems.every(row => row.governmentId === 71)) return null;
    const vessel = facts.vessels.find(row => row.id === 3)!;
    return {
      kind: 'award',
      governmentId: 71,
      notice: 'All survey districts registered.',
      refit:
        facts.systemId === 2
          ? null
          : {
              vesselDefinitionId: vessel.id,
              energy: vessel.cargoCapacity * 2,
              motion: facts.player.motion,
              rotationDegrees: facts.player.rotationDegrees + 15,
              resetCloak: true,
              refill: null,
            },
    };
  },
};

export function createGovernmentFixture(governments: GovernmentRules = surveyGovernments) {
  const base = createConstructionFixture({}, true, content => {
    content.lifecycle.strengthSystemIds.push(1);
    content.governments.push({ id: 71, name: 'Survey Charter Council' });
    content.lifecycle.standingSystemIds.push(73);
    content.starts.forEach(start => start.systemStandingDefaults.push({ systemId: 73, value: 0 }));
  });
  return createGameModule(base.definition, {
    ...base.rules,
    governments,
    production: { settleArrival: facts => ({ effects: [], randomState: facts.randomState }) },
  });
}
