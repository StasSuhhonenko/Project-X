/** The player notice has one sequence independent of its producing feature. */
import { PlayerNoticeSchema, type PlayerNotice, type UnsequencedNotice } from './entity-components';
import { commitWorld } from './world-schema';
import { selectPlayerEntity, type WorldState } from './world-state';

/** The largest safe integer is an exhausted counter in an imported world. */
export function canPublishNotice(previous: PlayerNotice | null): boolean {
  return previous?.sequence !== Number.MAX_SAFE_INTEGER;
}

/** HUD consumers compare notice identities for equality. Wrap to one before
 * exhaustion so a valid world stays saveable, including across a batch. */
export function nextNoticeSequence(previous: PlayerNotice | null, count = 1): number {
  if (!canPublishNotice(previous)) throw Error('Player notice sequence is exhausted.');
  const current = previous?.sequence ?? 0;
  const remaining = Number.MAX_SAFE_INTEGER - 1 - current;
  return count > remaining ? count - remaining : current + count;
}

export function publishPlayerNotice(world: WorldState, input: UnsequencedNotice): WorldState {
  const player = selectPlayerEntity(world);
  const sequence = nextNoticeSequence(player.feedback.notice);
  const notice = PlayerNoticeSchema.parse({ ...input, sequence });
  return commitWorld({
    ...world,
    entities: world.entities.map(entity =>
      entity.id === player.id ? { ...player, feedback: { ...player.feedback, notice } } : entity
    ),
  });
}
