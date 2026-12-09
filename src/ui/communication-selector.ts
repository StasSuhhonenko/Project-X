/** Narrow invalidation for a module-authored communication outcome. */
import type { AppStoreState } from '../app/app-store';
import type { PlayerFeedbackComponent } from '../simulation/model/entity-components';
import { selectPlayerEntity } from '../simulation/model/world-state';

/** A shallow subscriber observes only sequence/code/message. Ordinary clock,
 * movement and damage publications must not replay or repaint the outcome. */
export function selectCommunicationView(state: AppStoreState): PlayerFeedbackComponent['communication'] {
  const world = state.world;
  if (!world || world.status !== 'active') return null;
  return selectPlayerEntity(world).feedback.communication;
}
