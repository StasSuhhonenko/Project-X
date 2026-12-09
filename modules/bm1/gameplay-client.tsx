/** Prepared only after a new or restored session requests gameplay. */
import { useMemo } from 'react';
import type { GameModule } from '@engine/content/game-module';
import { loadPixiSceneDefinition } from '@engine/rendering/pixi/configuration';
import { devFreeze } from '@engine/simulation/dev-checks';
import type { GameplayPresentation as HostGameplay } from '@engine/ui/gameplay-presentation';
import type { GameplayClient } from '@engine/ui/module-client';
import { GameplayPresentation, TerminalPresentation } from './shell/gameplay-presentation';
import { createSpatialPresentation } from './shell/spatial-presentation';

export async function createGameplayClient(game: GameModule): Promise<GameplayClient> {
  const definition = await loadPixiSceneDefinition(game.definition);
  const BoundGameplay: HostGameplay = Object.assign(
    function BoundPresentation(props: import('@engine/ui/gameplay-presentation').GameplayPresentationProps) {
      // Keep the host's effective placements for contacts, offers and local
      // preparation. The spatial adapter retains the validated startup binding.
      const systems = props.definition.systems;
      const presentationDefinition = useMemo(() => devFreeze({ ...definition, systems }), [systems]);
      return <GameplayPresentation {...props} definition={presentationDefinition} />;
    },
    { travelPresentation: GameplayPresentation.travelPresentation }
  );
  return Object.freeze({
    GameplayPresentation: BoundGameplay,
    TerminalPresentation,
    spatial: createSpatialPresentation(definition),
  });
}
