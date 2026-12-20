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
  /** Resolves true when the browser holds sound until the player's first click
   * or key press on this page, and false when sound can play now or there is
   * no audio device. A start screen can use it to ask for that input only when
   * the browser needs it. */
  soundAwaitsInput(): Promise<boolean>;
}

export const SILENT_CUE: AudioCue = Object.freeze({ play() {}, stop() {} });
