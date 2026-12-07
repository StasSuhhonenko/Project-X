/** Player-feature fixtures own their exact shot/allocator/death assertions.
 * C10d adds autonomous emissions and departure that otherwise change those
 * unrelated counts or remove a replay subject. Stations are passive recipients
 * in these fixtures; run production ship decisions (including every draw,
 * timer and intent), but isolate their emissions and departure. Player
 * retaliation, damage, outcomes, movement, costs and content remain unchanged.
 * Full C10 suites test autonomous
 * combat without this adapter. This is not evidence of ordinary survival. */
import type { GameRules } from '@engine/simulation/contracts/game-rules';

export function isolatePlayerCombat(rules: GameRules): GameRules {
  return {
    ...rules,
    decideNpcCombat: context => {
      if (context.self.kind === 'station') return null;
      const result = rules.decideNpcCombat?.(context);
      if (!result) return null;
      return { ...result, beamShots: [], projectileShots: [], departure: null };
    },
  };
}
