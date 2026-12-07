import type { GovernmentRules } from '@engine/features/governments/governments-rules';
import { colonise } from './colonisation-rules';
import { crown } from './crowning-rules';
import { victory } from './victory-rules';

export const governments: GovernmentRules = Object.freeze<GovernmentRules>({
  colonise,
  crown,
  victory,
  // Source start literal planetData: Kardon (33) is unowned; Bajora (47) opposes Cardassia.
  additionalSystems: Object.freeze([
    Object.freeze({ id: 33, governmentId: null, opposingGovernmentId: null }),
    Object.freeze({ id: 47, governmentId: 4, opposingGovernmentId: 3 }),
  ]),
  classificationIds: Object.freeze([1, 2, 3, 4, 5, 6, 7]),
  classifyEntry: facts => {
    if (facts.governmentId === 16) return 3;
    if (facts.populationBillions <= 0 && facts.strength <= 0) return 6;
    // Missing source standing is undefined: neither comparison succeeds.
    if (facts.standing !== null && facts.standing < 0) return 1;
    if (facts.standing !== null && facts.standing >= 100) return 2;
    // The source compares colour to 5 for systems 29/32/33/34; it never assigns it.
    return 4;
  },
});
