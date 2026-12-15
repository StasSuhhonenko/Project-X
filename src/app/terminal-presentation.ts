/** Adapt the final validated world into a frozen display contract and guarded exits. */
import type { GameModule } from '../content/game-module';
import type { SpatialPresentation } from '../rendering/contracts/spatial-presentation';
import { devFreeze } from '../simulation/dev-checks';
import { selectPlayerEntity, type WorldState } from '../simulation/model/world-state';
import type { TerminalView } from '../ui/terminal-presentation';
import type { AppStore, AppStoreState } from './app-store';

/** Copy only final identity and sprite geometry; active gameplay owns no terminal view. */
export function selectTerminalView(
  state: AppStoreState,
  gameModule: GameModule,
  startedAtMs: number,
  projectPlayer?: SpatialPresentation['projectPlayer']
): TerminalView | null {
  const world = state.world;
  if (state.screen !== 'game' || !world || world.status !== 'player-destroyed') return null;
  if (!state.activeStartId) throw new Error('Terminal session has no selected start.');
  const player = selectPlayerEntity(world);
  return devFreeze({
    status: world.status,
    startId: state.activeStartId,
    playerDefinitionId: player.definitionId,
    systemId: player.location.systemId,
    playerSpatial: projectPlayer?.(world) ?? null,
    headingDegrees: player.location.rotationDegrees,
    startedAtMs,
  });
}

/** Reject delayed animation exits after restart, restore, menu or another terminal world. */
export function createTerminalIntents(store: AppStore, world: WorldState, sessionRevision: number) {
  const current = () => {
    const state = store.getState();
    return (
      state.screen === 'game' &&
      state.world === world &&
      world.status === 'player-destroyed' &&
      state.sessionRevision === sessionRevision
    );
  };
  return devFreeze({
    onReturnToMenu: () => {
      if (current()) store.getState().returnToMenu();
    },
    onRestart: () => {
      if (current()) store.getState().restartGame();
    },
  });
}
