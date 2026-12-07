/** Existing focused scenarios choose the independent module without encounter
 * traffic. Their authored actors and draw schedules remain explicit fixtures;
 * visit-encounter integration tests exercise the complete demo rule bundle. */
import { rules as demoRules } from '../../modules/demo/rules';

export const rules = Object.freeze({ ...demoRules, createVisitEncounter: undefined });
