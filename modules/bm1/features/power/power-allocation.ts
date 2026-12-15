/** Source slider balancing: preserve equal changes to peers before clamping.
 * Symbol-6-54618/55110/55603/56108 and Symbol-6-56602 own these rules. */
import { createPowerAllocation } from '@engine/features/power/power';
import type { PowerRules } from '@engine/features/power/power-rules';
import { devFreeze } from '@engine/simulation/dev-checks';

const channels = devFreeze([
  { id: 'reserves', initialPercent: 50, lowerBound: 190, inclusive: false },
  { id: 'engines', initialPercent: 50, lowerBound: 190, inclusive: false },
  { id: 'weapons', initialPercent: 50, lowerBound: 180, inclusive: false },
  { id: 'shields', initialPercent: 50, lowerBound: 190, inclusive: true },
]);

/** Four independent 0..100 sliders; clamping can leave their sum outside the balancing band. */
export const power: PowerRules = devFreeze({
  channels: channels.map(({ id, initialPercent }) => ({ id, initialPercent })),
  allocate(current, intent) {
    const channel = channels.find(row => row.id === intent.channelId);
    if (!channel) throw Error('Unknown power allocation control.');
    const assigned = { ...current, [intent.channelId]: intent.percent };
    const total = channels.reduce((sum, row) => sum + assigned[row.id]!, 0);
    // Each source iteration changes three peers, hence a three-point total step.
    // Calculate iteration counts so an extreme release never requires a long loop.
    const decreases = Math.max(0, Math.ceil((total - 200) / 3));
    const decreasedTotal = total - decreases * 3;
    const increases = Math.max(
      0,
      channel.inclusive
        ? Math.floor((channel.lowerBound - decreasedTotal) / 3) + 1
        : Math.ceil((channel.lowerBound - decreasedTotal) / 3)
    );
    return Object.fromEntries(
      channels.map(row => {
        const value = assigned[row.id]! + (row.id === channel.id ? 0 : increases - decreases);
        return [row.id, Math.max(0, Math.min(100, value))];
      })
    );
  },
} satisfies PowerRules);

/** Standalone policy tests and presentations without a live world use authored defaults. */
export const defaultPowerAllocation = createPowerAllocation(power);
