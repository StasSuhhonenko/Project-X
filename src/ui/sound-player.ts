/** Presentation-only playback. Sound never approves or delays a game action. */
export interface AudioCue {
  play(): void;
  stop(): void;
}

export interface SoundPlayer {
  cue(id: string): AudioCue;
  preload(ids: readonly string[]): void;
  setMusic(id: string | null): void;
  stopAll(): void;
}

export const SILENT_CUE: AudioCue = Object.freeze({ play() {}, stop() {} });
