/** The sole selected BM1 client entry. Local trusted code chooses its adapter. */
import { useEffect, useMemo } from 'react';
import type { GameModule } from '@engine/content/game-module';
import type { EntryPresentationProps } from '@engine/ui/entry-presentation';
import type { ModuleClient } from '@engine/ui/module-client';
import { createDeferredGameplay } from '@engine/ui/module-client';
import { createSessionActivationAudio } from './features/audio/session-activation-audio';
import { artworkStore } from './shell/artwork/use-artwork';
import { createOriginalCursor } from './shell/cursor/original-cursor';
import { EntryPresentation } from './shell/entry/entry-presentation';
import { entryArtworkAssets } from './shell/entry/entry-scenes';
import { startupArtworkAssets } from './shell/entry/startup-content';
import type { StartupDependencies } from './shell/entry/startup-sequence';
import { createOptionsController } from './shell/options/options-controller';

export async function createModuleClient(game: GameModule): Promise<ModuleClient> {
  // The original shows the OS pointer during the intro and attaches its arrow
  // at the startup reset, so the entry sequence decides when it appears. The
  // client retains the binding while Options and later source resets decide
  // whether it overrides the OS pointer.
  const options = createOptionsController();
  const activationAudio = createSessionActivationAudio();
  let cursor: ReturnType<typeof createOriginalCursor> | null = null;
  const releaseOptions = options.subscribe(() => {
    if (options.getSnapshot().cursorAttached) cursor ??= createOriginalCursor();
    cursor?.setEnabled(options.getSnapshot().cursorAttached);
  });
  // Page lifetime: the complete entry is decoded once and retained, so Return to
  // menu from gameplay needs no decode gate. Gameplay sets hold their own leases.
  const entryArtwork = artworkStore.acquire([...entryArtworkAssets(), ...startupArtworkAssets]);
  let reportProgress: ((fraction: number) => void) | null = null;
  let gameplayReady = false;
  let entryVisited = false;
  const gameplay = createDeferredGameplay(async () => {
    const { createGameplayClient } = await import('./gameplay-client');
    reportProgress?.(0.5);
    return createGameplayClient(game, options, activationAudio);
  });
  const prepareGameplay: StartupDependencies['prepare'] = async (progress, signal) => {
    if (signal.aborted) return;
    if (gameplayReady) {
      progress(1);
      return;
    }
    reportProgress = progress;
    const releaseProgress = () => {
      if (reportProgress === progress) reportProgress = null;
    };
    signal.addEventListener('abort', releaseProgress, { once: true });
    try {
      await gameplay.loadGameplay();
      gameplayReady = true;
      if (!signal.aborted) progress(1);
    } finally {
      signal.removeEventListener('abort', releaseProgress);
      releaseProgress();
    }
  };
  function BoundEntry(props: EntryPresentationProps) {
    const replayIntro = useMemo(() => !entryVisited, []);
    useEffect(() => {
      entryVisited = true;
    }, []);
    return (
      <EntryPresentation
        {...props}
        prepareGameplay={prepareGameplay}
        replayIntro={replayIntro}
        onSourceCursorAttach={options.sourceCursorAttached}
        options={options}
        activationAudio={activationAudio}
      />
    );
  }
  return Object.freeze({
    EntryPresentation: BoundEntry,
    loadGameplay: gameplay.loadGameplay,
    dispose: () => {
      reportProgress = null;
      releaseOptions();
      cursor?.dispose();
      try {
        gameplay.dispose();
      } finally {
        entryArtwork.release();
        artworkStore.dispose();
      }
    },
  });
}
