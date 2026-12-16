import type { AudioSettings } from '../../platform/browser/audio-settings';

export interface AudioSettingsView {
  readonly volume: number;
  readonly muted: boolean;
}

export function selectAudioSettings(settings: AudioSettings): AudioSettingsView {
  return settings.getSnapshot();
}
