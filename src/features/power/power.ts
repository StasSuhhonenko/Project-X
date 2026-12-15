/** Validated power transitions. No policy can mutate unrelated world state. */
import type { GameModule } from '../../content/game-module';
import { devFreeze } from '../../simulation/dev-checks';
import { commitWorld, type WorldState } from '../../simulation/model/world-schema';
import type { PowerRules } from './power-rules';
import { PowerAllocationIntentSchema, PowerAllocationStateSchema, type PowerAllocationState } from './power-state';

/** Fresh allocation, also used by the vessel replacement lifecycle. */
export function createPowerAllocation(rules: PowerRules): PowerAllocationState {
  return devFreeze(Object.fromEntries(rules.channels.map(channel => [channel.id, channel.initialPercent])));
}

/** Reject missing, extra or malformed channels at save and module-result boundaries. */
export function validatePowerAllocation(input: unknown, rules: PowerRules): PowerAllocationState {
  const state = PowerAllocationStateSchema.parse(input);
  if (
    Object.keys(state).length !== rules.channels.length ||
    !rules.channels.every(channel => Object.hasOwn(state, channel.id))
  )
    throw Error('Power allocation must match declared channels.');
  return state;
}

/** Apply one release atomically; invalid intents and unavailable worlds retain identity. */
export function setPowerAllocation(world: WorldState, game: GameModule, input: unknown): WorldState {
  const rules = game.rules.power;
  if (world.status !== 'active' || !rules || !world.powerAllocation) return world;
  const intent = PowerAllocationIntentSchema.safeParse(input);
  if (!intent.success || !rules.channels.some(channel => channel.id === intent.data.channelId)) return world;
  const allocation = validatePowerAllocation(rules.allocate(world.powerAllocation, intent.data), rules);
  if (rules.channels.every(channel => allocation[channel.id] === world.powerAllocation![channel.id])) return world;
  return commitWorld({ ...world, powerAllocation: allocation });
}
