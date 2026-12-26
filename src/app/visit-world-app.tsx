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
import { createRoot, type Root } from 'react-dom/client';
import { loadGameModule, type GameModule } from '../content/game-module';
import { parseSaveSlotPolicy, type SaveSlotPolicyInput } from '../persistence/save-slot-policy';
import { createAudioSettings } from '../platform/browser/audio-settings';
import { createBrowserAudio } from '../platform/browser/browser-audio';
import { createSessionSeed } from '../platform/browser/session-seed';
import type { GameRules } from '../simulation/contracts/game-rules';
import { AudioSettingsControl } from '../ui/audio-settings/audio-settings';
import type { ModuleClient } from '../ui/module-client';
import { App } from './app';
import { createAppStore } from './app-store';
import { AppStoreProvider } from './app-store-context';
import type { DisposeGame } from './module-app';

export interface VisitWorldModule {
  readonly rules: GameRules;
  /** Lazily imports the module's `client.tsx`, keeping it out of the first chunk. */
  readonly loadClient: () => Promise<{ createModuleClient(game: GameModule): Promise<ModuleClient> }>;
  /** Browser save slots; absent keeps one browser slot with manual saving. */
  readonly saveSlots?: SaveSlotPolicyInput;
}

export async function mountVisitWorldApp(host: HTMLElement, module: VisitWorldModule): Promise<DisposeGame> {
  const gameModule = await loadGameModule(module.rules);
  const saveSlotPolicy = module.saveSlots === undefined ? null : parseSaveSlotPolicy(module.saveSlots);
  const { createModuleClient } = await module.loadClient();
  const client = await createModuleClient(gameModule);
  document.title = gameModule.definition.title;
  // Each new game draws fresh entropy, like the clock-seeded legacy random().
  const store = createAppStore(gameModule, { sessionSeed: createSessionSeed });
  const settings = createAudioSettings();
  const audio = createBrowserAudio(settings);
  let root: Root | null = null;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    try {
      root?.unmount();
    } finally {
      try {
        client.dispose();
      } finally {
        audio.dispose();
      }
    }
  };
  try {
    root = createRoot(host);
    root.render(
      <StrictMode>
        <AppStoreProvider store={store}>
          <App
            audio={audio}
            audioTools={<AudioSettingsControl settings={settings} />}
            store={store}
            gameModule={gameModule}
            entryPresentation={client.EntryPresentation}
            saveSlotPolicy={saveSlotPolicy}
            loadGameplay={client.loadGameplay}
          />
        </AppStoreProvider>
      </StrictMode>
    );
  } catch (error) {
    try {
      dispose();
    } catch {
      /* Preserve the initiating mount failure after attempting all cleanup. */
    }
    throw error;
  }
  return dispose;
}
