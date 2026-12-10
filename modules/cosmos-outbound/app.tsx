import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { MountGame } from '@engine/app/module-app';
import { createIndexedDbSaveSlot } from '@engine/platform/browser/indexeddb-save-slot';
import { EntryScreen } from './shell/entry/entry-screen';
import { GameStoreContext, useGameSelector } from './shell/game-context';
import { GameScreen } from './shell/game-screen';
import { createGameStore } from './shell/game-store';
import { loadModuleDefinition, MODULE_ID, type GameContent } from './world/content-schema';
import './shell/cosmos.css';

function SessionScreen({ content }: { readonly content: GameContent }) {
  const playing = useGameSelector(state => state.game !== null);
  return playing ? <GameScreen content={content} /> : <EntryScreen title={content.title} />;
}

function App({ content }: { readonly content: GameContent }) {
  const [store] = useState(() => createGameStore(content, createIndexedDbSaveSlot(MODULE_ID)));
  return (
    <GameStoreContext.Provider value={store}>
      <div className="cosmos-app">
        <SessionScreen content={content} />
      </div>
    </GameStoreContext.Provider>
  );
}

export const mountGame: MountGame = async host => {
  const definition = await loadModuleDefinition();
  document.title = definition.title;
  const root = createRoot(host);
  root.render(
    <StrictMode>
      <App content={definition} />
    </StrictMode>
  );
  return () => root.unmount();
};
