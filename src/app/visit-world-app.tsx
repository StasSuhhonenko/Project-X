/**
 * Mounts the shared visit-world game: the world model, store, `App` and
 * `GameRules` contract that BM1 and the demo use. Each such module calls this
 * from its own `app.tsx` with its rules and a lazy client import.
 *
 * Order matters: content is validated and the module's entry client is loaded
 * before any store or React root exists, so invalid data or a failed chunk
 * reaches the host's startup failure message instead of a half-built page.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { loadGameModule, type GameModule } from '../content/game-module';
import { createSessionSeed } from '../platform/browser/session-seed';
import type { GameRules } from '../simulation/contracts/game-rules';
import type { ModuleClient } from '../ui/module-client';
import { App } from './app';
import { createAppStore } from './app-store';
import { AppStoreProvider } from './app-store-context';
import type { DisposeGame } from './module-app';

export interface VisitWorldModule {
  readonly rules: GameRules;
  /** Lazily imports the module's `client.tsx`, keeping it out of the first chunk. */
  readonly loadClient: () => Promise<{ createModuleClient(game: GameModule): Promise<ModuleClient> }>;
}

export async function mountVisitWorldApp(host: HTMLElement, module: VisitWorldModule): Promise<DisposeGame> {
  const gameModule = await loadGameModule(module.rules);
  const { createModuleClient } = await module.loadClient();
  const client = await createModuleClient(gameModule);
  document.title = gameModule.definition.title;
  // Each new game draws fresh entropy, like the clock-seeded legacy random().
  const store = createAppStore(gameModule, { sessionSeed: createSessionSeed });
  const root = createRoot(host);
  root.render(
    <StrictMode>
      <AppStoreProvider store={store}>
        <App
          store={store}
          gameModule={gameModule}
          entryPresentation={client.EntryPresentation}
          loadGameplay={client.loadGameplay}
        />
      </AppStoreProvider>
    </StrictMode>
  );
  return () => {
    try {
      root.unmount();
    } finally {
      client.dispose();
    }
  };
}
