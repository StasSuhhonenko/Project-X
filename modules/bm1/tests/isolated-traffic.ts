/** Legacy feature fixtures pin their own numeric outcomes without independent
 * ambient encounters killing/replacing each other during thousands of ticks.
 * Consume the real encounter generation draws so world continuation stays
 * identical at entry; omit only visit traffic. Authored NPCs, station defenders,
 * paid commands, source stats and production hit/death policy remain intact.
 * Full-population encounter tests separately prove traffic combat and death outcomes. */
import type { GameRules } from '@engine/simulation/contracts/game-rules';

export function withoutVisitTraffic(rules: GameRules): GameRules {
  return {
    ...rules,
    createVisitEncounter: context => {
      const result = rules.createVisitEncounter!(context);
      return { ...result, ships: [] };
    },
  };
}
