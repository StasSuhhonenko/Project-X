/** Prepared only after a new or restored session requests gameplay. */
import { useMemo } from 'react';
import type { GameModule } from '@engine/content/game-module';
import { loadPixiSceneDefinition } from '@engine/rendering/pixi/configuration';
import { devFreeze } from '@engine/simulation/dev-checks';
import type { GameplayPresentation as HostGameplay } from '@engine/ui/gameplay-presentation';
import type { GameplayClient } from '@engine/ui/module-client';
import type { SessionActivationAudio } from './features/audio/session-activation-audio';
import { autoTarget } from './features/combat/auto-target';
import { createAutoTargetSession } from './features/combat/auto-target-session';
import { selectScanReport } from './features/combat/scan-report-view';
import { selectDiplomaticReport } from './features/governments/diplomatic-report-view';
import { createCargoPodEffects } from './features/trade/ui/cargo-pod-effects';
import { GameplayPresentation, TerminalPresentation } from './shell/gameplay-presentation';
import type { OptionsController } from './shell/options/options-controller';
import { createSpatialPresentation } from './shell/spatial-presentation';
import { withPlayerGovernmentName } from './world/government-names';

export async function createGameplayClient(
  game: GameModule,
  options: OptionsController,
  activationAudio?: SessionActivationAudio
): Promise<GameplayClient> {
  const definition = await loadPixiSceneDefinition(game.definition);
  const cargoPods = createCargoPodEffects();
  const autoTargetSession = createAutoTargetSession();
  const BoundGameplay: HostGameplay = Object.assign(
    function BoundPresentation(props: import('@engine/ui/gameplay-presentation').GameplayPresentationProps) {
      // Keep the host's effective placements for contacts, offers and local
      // preparation. The spatial adapter retains the validated startup binding.
      const systems = props.definition.systems;
      const reports = {
        scan: selectScanReport({ ...props, definition: withPlayerGovernmentName(props.definition, props.identity) }),
        diplomacy: selectDiplomaticReport(props),
      };
      const presentationDefinition = useMemo(() => devFreeze({ ...definition, systems }), [systems]);
      return (
        <GameplayPresentation
          {...props}
          definition={presentationDefinition}
          cargoPods={cargoPods}
          reports={reports}
          autoTargetSession={autoTargetSession}
          {...(activationAudio ? { activationAudio } : {})}
          onAutoTarget={() => {
            if (!props.targeting) return false;
            const id = autoTarget(props.targeting, autoTargetSession.isEnabled());
            if (id === null || id === props.target?.id || !props.onSelectTarget) return false;
            return props.onSelectTarget(id) !== false;
          }}
        />
      );
    },
    {
      deathHoldDurationMs: GameplayPresentation.deathHoldDurationMs,
      travelPresentation: GameplayPresentation.travelPresentation,
      sampleControls: (
        controls: import('@engine/simulation/commands/player-controls').PlayerControls,
        context: { sessionRevision: number; vesselRevision: number }
      ) => {
        autoTargetSession.observe(context.sessionRevision, context.vesselRevision);
        return { ...controls, assistedTargeting: autoTargetSession.isEnabled() };
      },
    }
  );
  return Object.freeze({
    GameplayPresentation: BoundGameplay,
    TerminalPresentation,
    spatial: createSpatialPresentation(definition, cargoPods, options),
  });
}
