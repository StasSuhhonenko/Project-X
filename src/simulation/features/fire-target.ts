/** Optional targeting assistance selects identity only; the engine retains eligibility. */
import type { WeaponDefinition } from '../../content/schemas/game-content';
import type { SystemDefinition } from '../../content/schemas/game-module';
import { selectSystemGovernments } from '../../features/governments/governments';
import type { GameRules } from '../contracts/game-rules';
import { devFreeze } from '../dev-checks';
import type { Position } from '../model/entity-components';
import type { PlayerMovementState } from '../model/player-state';
import { isSelectableWorldEntity } from '../model/world-schema';
import type { PrimaryWeaponState } from '../model/world-state';
import { canSelectNpc, selectPlayerEntity, selectWorldTarget, type WorldState } from '../model/world-state';

export interface TargetCandidate {
  readonly id: string;
  readonly position: Position;
  readonly governmentId: number | null;
}
export interface FireTargetContext {
  readonly candidates: readonly TargetCandidate[];
  readonly playerPosition: Position;
  readonly cameraZoom: number;
}

/** Sparse actor slots preserve allocation order. Pending structures have no
 * combat slot and the selection owner rejects their markers. */
export function selectFireTargetContext(
  world: WorldState,
  systems: readonly SystemDefinition[],
  playerPosition = selectPlayerEntity(world).location.position,
  cameraZoom = world.cameraZoom
): FireTargetContext {
  const player = selectPlayerEntity(world);
  const slots = world.specialActorSlots.filter((id): id is string => id !== null);
  const system = systems.find(system => system.id === player.location.systemId);
  const candidates = devFreeze(
    slots.flatMap(id => {
      const actor = world.entities.find(entity => entity.id === id);
      if (
        !actor ||
        !isSelectableWorldEntity(actor) ||
        actor.location.systemId !== player.location.systemId ||
        !canSelectNpc(world, actor)
      )
        return [];
      return [
        devFreeze({
          id,
          position: devFreeze({ ...actor.location.position }),
          governmentId:
            actor.kind === 'npc-ship'
              ? actor.governmentId
              : system
                ? selectSystemGovernments(world, system).governmentId
                : null,
        }),
      ];
    })
  );
  return devFreeze({ candidates, playerPosition: devFreeze({ ...playerPosition }), cameraZoom });
}

/** Both firing paths use the same readiness gate before invoking assistance. */
export function isAssistedFireReady(
  assisted: boolean,
  requested: boolean,
  player: Pick<PlayerMovementState, 'repairing' | 'flightMode'>,
  armament: Pick<PrimaryWeaponState, 'cooldownRemainingFrames'>,
  weapon: WeaponDefinition | null | undefined
): boolean {
  return (
    assisted &&
    requested &&
    armament.cooldownRemainingFrames <= 0 &&
    weapon != null &&
    !player.repairing &&
    player.flightMode !== 'warp'
  );
}

/** Runs before a ready channel's fire invocation, including special weapons.
 * Null means retain selection. A policy cannot choose a foreign or hidden actor. */
export function prepareFireTarget(
  world: WorldState,
  rules: GameRules,
  systems: readonly SystemDefinition[],
  position: Position,
  zoom: number,
  requested: boolean
): WorldState {
  if (!requested || !rules.selectFireTarget) return world;
  const context = selectFireTargetContext(world, systems, position, zoom);
  const id = rules.selectFireTarget(context);
  if (id === null) return world;
  if (!context.candidates.some(candidate => candidate.id === id))
    throw new Error('Fire target policy selected an ineligible actor.');
  return selectWorldTarget(world, id);
}
