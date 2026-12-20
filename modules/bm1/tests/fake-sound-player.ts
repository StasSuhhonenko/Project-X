/** Presentation tests observe sound identity without browser playback stubs. */
import { vi } from 'vitest';
import type { AudioCue, SoundPlayer } from '@engine/ui/sound-player';

export function createFakeSoundPlayer() {
  const cues = new Map<string, AudioCue>();
  const played = vi.fn<(id: string) => void>();
  const stopped = vi.fn<(id: string) => void>();
  const sound: SoundPlayer = {
    cue: id => {
      let cue = cues.get(id);
      if (!cue) {
        cue = { play: () => played(id), stop: () => stopped(id) };
        cues.set(id, cue);
      }
      return cue;
    },
    preload: vi.fn(),
    setMusic: vi.fn(),
    stopAll: vi.fn(),
    soundAwaitsInput: vi.fn(async () => false),
  };
  return { sound, played, stopped };
}
