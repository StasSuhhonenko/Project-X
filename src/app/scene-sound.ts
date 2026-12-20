import type { AudioScope, BrowserAudio } from '../platform/browser/browser-audio';
import { SILENT_CUE, type AudioCue, type SoundPlayer } from '../ui/sound-player';

/** The facade survives effect replay; each effect owns a fresh playback scope. */
export function createSceneSound(audio: BrowserAudio | undefined, sounds: Readonly<Record<string, string>> = {}) {
  let scope: AudioScope | null = null;
  const cues = new Map<string, AudioCue>();
  const cue = (url: string | null): AudioCue => {
    const current = () => {
      if (!scope || !url) return SILENT_CUE;
      let handle = cues.get(url);
      if (!handle) {
        handle = scope.cue(url);
        cues.set(url, handle);
      }
      return handle;
    };
    return Object.freeze({ play: () => current().play(), stop: () => current().stop() });
  };
  const resolve = (id: string) => (Object.hasOwn(sounds, id) ? assetUrl(sounds[id]) : null);
  const player: SoundPlayer = Object.freeze({
    cue: (id: string) => cue(resolve(id)),
    preload: (ids: readonly string[]) => scope?.preload(ids.map(resolve).filter((url): url is string => url !== null)),
    setMusic: (id: string | null) => scope?.setMusic(id === null ? null : resolve(id)),
    stopAll: () => scope?.stopAll(),
    // Asking does not play anything, so it needs no active scope.
    soundAwaitsInput: () => audio?.soundAwaitsInput() ?? Promise.resolve(false),
  });
  return Object.freeze({
    player,
    /** A cue for a module asset path, such as the definition's travel sound. */
    assetCue: (path: string | undefined) => cue(assetUrl(path)),
    activate: () => {
      scope ??= audio?.createScope() ?? null;
    },
    deactivate: () => {
      scope?.dispose();
      scope = null;
      cues.clear();
    },
  });
}

/** Module assets are served under /game/; this is the one place audio builds it. */
function assetUrl(path: string | undefined): string | null {
  return path ? `/game/${path}` : null;
}
