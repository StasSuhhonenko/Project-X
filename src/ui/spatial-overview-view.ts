/** Frozen current-scene geometry for overview/minimap presentation. No inactive
 * world cache, faction inference or renderer objects cross this boundary. */
import { z } from 'zod';
import type { AppStoreState } from '../app/app-store';
import type { GameModuleDefinition } from '../content/schemas/game-module';
import { selectSystemGovernments } from '../features/governments/governments';
import { actorNavigation, isDecisionActor } from '../simulation/model/decision-actor';
import { RuntimeEntityIdSchema } from '../simulation/model/entity-components';
import { selectPlayerEntity } from '../simulation/model/world-state';

export const WorldActivationSchema = z
  .object({
    sequence: z.number().int().positive(),
    id: RuntimeEntityIdSchema,
    kind: z.enum(['planet', 'station', 'npc-ship']),
    selectedBefore: z.boolean(),
    construction: z.literal('pending').optional(),
  })
  .strict()
  .readonly();
export type WorldActivation = z.infer<typeof WorldActivationSchema>;
export const SpatialOverviewSchema = z
  .array(
    z
      .object({
        id: RuntimeEntityIdSchema,
        kind: z.enum(['planet', 'station', 'npc-ship']),
        /** Content definition of a selectable entity, so a presentation can
         * prepare its artwork before selection. Planets have none. */
        definitionId: z.number().int().positive().optional(),
        /** Current allegiance of ships and stations; absent for planets. */
        governmentId: z.number().int().positive().nullable().optional(),
        relativeX: z.number().finite(),
        relativeY: z.number().finite(),
        selected: z.boolean(),
        construction: z.literal('pending').optional(),
        cloaked: z.boolean().optional(),
        /** Live navigation intent of any decision actor (ship or combat station);
         * presentation must not infer hostility from allegiance. */
        targetsPlayer: z.boolean().optional(),
        /** Membership in the player's fleet. `created`: the ship was created
         * into the fleet (purchase, launch or a visit's fleet presence).
         * `captured`: a live actor captured during this visit; it becomes
         * `created` when it is re-created on a later visit. Absent otherwise.
         * Presentations decide what membership means for their markers. */
        fleet: z.enum(['created', 'captured']).optional(),
      })
      .strict()
      .readonly()
  )
  .readonly();
export type SpatialOverview = z.infer<typeof SpatialOverviewSchema>;

/** World units relative to the player; display scale and edge rules belong to
 * the selected presentation. Removed entities disappear in the same publication. */
export function selectSpatialOverview(
  state: AppStoreState,
  definition: Pick<GameModuleDefinition, 'systems'>
): SpatialOverview {
  const world = state.world;
  if (!world || world.status !== 'active') return Object.freeze([]);
  const player = selectPlayerEntity(world);
  const system = definition.systems.find(row => row.id === player.location.systemId);
  if (!system) throw new Error('Overview requires the active system definition.');
  const stationGovernmentId = selectSystemGovernments(world, system).governmentId;
  return Object.freeze(
    world.entities.flatMap(entity => {
      if (entity.kind === 'player-ship' || entity.location.systemId !== player.location.systemId) return [];
      const deployment = world.fleet?.deployments.find(link => link.entityId === entity.id);
      return [
        Object.freeze({
          id: entity.id,
          kind: entity.kind,
          ...(entity.kind === 'station' && entity.construction ? { construction: entity.construction } : {}),
          ...(entity.kind === 'planet'
            ? {}
            : {
                definitionId: entity.definitionId,
                governmentId: entity.kind === 'station' ? stationGovernmentId : entity.governmentId,
              }),
          relativeX: entity.location.position.x - player.location.position.x,
          relativeY: entity.location.position.y - player.location.position.y,
          selected: entity.id === world.selectedTargetEntityId,
          ...(isDecisionActor(entity) ? { targetsPlayer: actorNavigation(entity).targetEntityId === player.id } : {}),
          ...(entity.kind === 'npc-ship' && entity.combat.cloaked ? { cloaked: true } : {}),
          ...(deployment ? { fleet: deployment.captured ? ('captured' as const) : ('created' as const) } : {}),
        }),
      ];
    })
  );
}
