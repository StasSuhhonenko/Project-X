/** The player notice has one sequence independent of its producing feature. */
import { PlayerNoticeSchema, type UnsequencedNotice } from './entity-components';
import { commitWorld } from './world-schema';
import { selectPlayerEntity, type WorldState } from './world-state';

export function publishPlayerNotice(world: WorldState, input: UnsequencedNotice): WorldState {
  const player = selectPlayerEntity(world);
  const sequence = (player.feedback.notice?.sequence ?? 0) + 1;
  if (!Number.isSafeInteger(sequence)) throw Error('Player notice sequence is exhausted.');
  const notice = PlayerNoticeSchema.parse({ ...input, sequence });
  return commitWorld({
    ...world,
    entities: world.entities.map(entity =>
      entity.id === player.id ? { ...player, feedback: { ...player.feedback, notice } } : entity
    ),
  });
}
