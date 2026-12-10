/** Project trusted authoritative state without broad entity/world subscriptions. */
import type { AppStoreState } from '../app/app-store';
import { totalCargoTons } from '../features/cargo/cargo-quantities';
import { devFreeze } from '../simulation/dev-checks';
import type { PlayerMotionComponent } from '../simulation/model/entity-components';
import { selectPlayerEntity } from '../simulation/model/world-state';

/** Display-only values in the units of their authoritative components. */
export interface GameHudView {
  readonly playerDefinitionId: number;
  readonly systemId: number;
  readonly hull: number;
  readonly shields: number;
  readonly energy: number;
  readonly weaponDefinitionId: number | null;
  readonly cooldownRemainingFrames: number;
  readonly shotSequence: number;
  readonly resources: Readonly<Record<string, number>>;
  /** Ordinary cargo in tons, separate from resource balances. */
  readonly cargoUsed: number;
  readonly speedPerFrame: number;
  readonly flightMode: PlayerMotionComponent['flightMode'];
  readonly positionX: number;
  readonly positionY: number;
  readonly zoom: number;
  readonly noticeCode: string | null;
  readonly noticeMessage: string | null;
  /** Equal repeated text still changes sequence for semantic announcements. */
  readonly noticeSequence: number | null;
  readonly repairing: boolean;
}

/** Freeze the focused view in development builds. `resources` is the world's
 * own read-only map, shared rather than copied so the view stays cheap. */
export function selectGameHudView(state: AppStoreState): GameHudView | null {
  if (!state.world) return null;
  const player = selectPlayerEntity(state.world);
  return devFreeze({
    playerDefinitionId: player.definitionId,
    systemId: player.location.systemId,
    hull: player.condition.hull,
    shields: player.condition.shields,
    energy: player.condition.energy,
    weaponDefinitionId: player.armament.weaponDefinitionId,
    cooldownRemainingFrames: player.armament.cooldownRemainingFrames,
    shotSequence: player.armament.shotSequence,
    resources: player.inventory.resources,
    cargoUsed: totalCargoTons(player.inventory.cargo),
    speedPerFrame: player.motion.speedPerFrame,
    flightMode: player.motion.flightMode,
    positionX: player.location.position.x,
    positionY: player.location.position.y,
    zoom: state.world.cameraZoom,
    noticeCode: player.feedback.notice?.code ?? null,
    noticeMessage: player.feedback.notice?.message ?? null,
    noticeSequence: player.feedback.notice?.sequence ?? null,
    repairing: player.condition.repairing,
  });
}
