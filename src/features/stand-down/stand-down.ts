/** A player's request, over communication, that a ship attacking them stop.
 * The host checks that the request applies; the module decides the answer. */
import type { GameRules } from '../../simulation/contracts/game-rules';
import { NpcStandDownContextSchema, NpcTargetResponseSchema } from '../../simulation/contracts/npc-decision-rules';
import { devFreeze } from '../../simulation/dev-checks';
import { validateTarget } from '../../simulation/features/npc-combat';
import { freezeWorld } from '../../simulation/model/world-schema';
import {
  isDepartingActor,
  selectPlayerEntity,
  selectWorldEntity,
  type WorldState,
} from '../../simulation/model/world-state';

/** `unavailable` means the request did not apply and nothing was asked:
 * no such live ship in the active system, or it is not targeting the player. */
export type StandDownOutcome = 'accepted' | 'refused' | 'unavailable';

/** Ask the ship `entityId` to stop attacking the player. Only an accepted
 * answer changes the world, and only that ship's alert and target. */
export function requestNpcStandDown(
  world: WorldState,
  entityId: string,
  rules: Pick<GameRules, 'respondToStandDownRequest'>
): { readonly world: WorldState; readonly outcome: StandDownOutcome } {
  const unavailable = { world, outcome: 'unavailable' as const };
  const respond = rules.respondToStandDownRequest;
  if (world.status !== 'active' || !respond) return unavailable;
  const player = selectPlayerEntity(world);
  const actor = selectWorldEntity(world, entityId);
  if (!actor || actor.kind !== 'npc-ship' || actor.condition.hull === 0 || isDepartingActor(actor)) return unavailable;
  if (actor.location.systemId !== player.location.systemId) return unavailable;
  if (actor.navigation.targetEntityId !== player.id) return unavailable;
  const planet = world.entities.find(
    entity => entity.kind === 'planet' && entity.location.systemId === player.location.systemId
  );
  if (!planet) return unavailable;
  const context = NpcStandDownContextSchema.parse({
    actor: devFreeze({
      id: actor.id,
      governmentId: actor.governmentId,
      combat: actor.combat,
      targetEntityId: actor.navigation.targetEntityId,
    }),
    playerEntityId: player.id,
    planetEntityId: planet.id,
  });
  const result = respond(context);
  if (result === null) return { world, outcome: 'refused' };
  // A module answer is trusted code but still must name a live local target.
  const response = NpcTargetResponseSchema.parse(result);
  validateTarget(world, response.targetEntityId, actor.id);
  return {
    outcome: 'accepted',
    world: freezeWorld({
      ...world,
      entities: world.entities.map(entity =>
        entity.id === actor.id && entity.kind === 'npc-ship'
          ? {
              ...entity,
              combat: { ...entity.combat, alert: response.alert },
              navigation: { ...entity.navigation, targetEntityId: response.targetEntityId },
            }
          : entity
      ),
    }),
  };
}
