/** Frozen current-scene geometry for overview/minimap presentation. No inactive
 * world cache, faction inference or renderer objects cross this boundary. */
import type { AppStoreState } from '../app/app-store';
import type { GameModuleDefinition } from '../content/schemas/game-module';
import { selectSystemGovernments } from '../features/governments/governments';
import { devFreeze } from '../simulation/dev-checks';
import { actorNavigation, isDecisionActor } from '../simulation/model/decision-actor';
import { selectPlayerEntity } from '../simulation/model/world-state';

type SelectableKind = 'planet' | 'station' | 'npc-ship';

export interface WorldActivation {
  readonly sequence: number;
  readonly id: string;
  readonly kind: SelectableKind;
  readonly selectedBefore: boolean;
  /** Shift was held on the click; absent means not held. */
  readonly shiftKey?: boolean | undefined;
  readonly construction?: 'pending' | undefined;
}

export type SpatialOverview = readonly {
  readonly id: string;
  readonly kind: SelectableKind;
  /** Content definition for preparing artwork before selection. Planets have none. */
  readonly definitionId?: number;
  /** Current allegiance of ships and stations. Absent for planets. */
  readonly governmentId?: number | null;
  readonly relativeX: number;
  readonly relativeY: number;
  readonly selected: boolean;
  readonly construction?: 'pending';
  readonly cloaked?: boolean;
  /** Live navigation intent of a ship or combat station. */
  readonly targetsPlayer?: boolean;
  /** Captured ships keep that marker for this visit, then return as created. */
  readonly fleet?: 'created' | 'captured';
}[];

/** World units relative to the player; display scale and edge rules belong to
 * the selected presentation. Removed entities disappear in the same publication. */
export function selectSpatialOverview(
  state: AppStoreState,
  definition: Pick<GameModuleDefinition, 'systems'>
): SpatialOverview {
  const world = state.world;
  if (!world || world.status !== 'active') return devFreeze([]);
  const player = selectPlayerEntity(world);
  const system = definition.systems.find(row => row.id === player.location.systemId);
  if (!system) throw new Error('Overview requires the active system definition.');
  const stationGovernmentId = selectSystemGovernments(world, system).governmentId;
  return devFreeze(
    world.entities.flatMap(entity => {
      if (entity.kind === 'player-ship' || entity.location.systemId !== player.location.systemId) return [];
      const deployment = world.fleet?.deployments.find(link => link.entityId === entity.id);
      return [
        devFreeze({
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
