import { useCallback, useEffect, useMemo } from 'react';
import type { GameContent } from '../world/content-schema';
import { useGameSelector, useGameStore } from './game-context';
import { gameIntent } from './game-intent';
import { startGameLoop } from './game-loop';
import { Hud } from './hud/hud';
import { Minimap } from './hud/minimap';
import { GameTouchControls } from './input/touch-layout';
import { SystemViewport } from './scene/system-viewport';
import { StationPanel } from './station/station-panel';

export function GameScreen({ content }: { readonly content: GameContent }) {
  const store = useGameStore();
  const intent = useMemo(() => gameIntent(store), [store]);
  const selectedId = useGameSelector(state => state.selectedId);
  const docked = useGameSelector(state => state.game?.travel.mode === 'docked');
  const getState = useCallback(() => store.getState().game!, [store]);
  useEffect(() => startGameLoop(store), [store]);
  return (
    <main className="cosmos-game">
      <SystemViewport
        content={content}
        getState={getState}
        selectedId={selectedId}
        onSelect={intent.select}
        onCursorWorld={intent.cursorWorld}
      />
      <Hud content={content} />
      <Minimap content={content} onSelect={intent.select} />
      {docked && <StationPanel content={content} />}
      <GameTouchControls />
    </main>
  );
}
