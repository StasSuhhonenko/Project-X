/** Independent survey jurisdictions classify inspection status, never map colours. */
import { createGameModule } from '../../src/content/game-module';
import type { GovernmentRules } from '../../src/features/governments/governments-rules';
import { createConstructionFixture } from './construction-module';

export const surveyGovernments: GovernmentRules = {
  classificationIds: [101, 202],
  classifyEntry: facts => (facts.strength > 30 ? 101 : 202),
};

export function createGovernmentFixture(governments: GovernmentRules = surveyGovernments) {
  const base = createConstructionFixture({}, true, content => content.lifecycle.strengthSystemIds.push(1));
  return createGameModule(base.definition, {
    ...base.rules,
    governments,
    production: { settleArrival: facts => ({ effects: [], randomState: facts.randomState }) },
  });
}
