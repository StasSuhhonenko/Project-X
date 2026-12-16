import { useId, useSyncExternalStore } from 'react';
import type { AudioSettings } from '../../platform/browser/audio-settings';
import { selectAudioSettings } from './audio-settings-view';

export function AudioSettingsControl({ settings }: { readonly settings: AudioSettings }) {
  const id = useId();
  const view = useSyncExternalStore(
    settings.subscribe,
    () => selectAudioSettings(settings),
    () => selectAudioSettings(settings)
  );
  return (
    <fieldset aria-label="Audio settings">
      <legend>Audio</legend>
      <label htmlFor={`${id}-mute`}>
        <input
          id={`${id}-mute`}
          type="checkbox"
          checked={view.muted}
          onChange={event => settings.setMuted(event.currentTarget.checked)}
        />
        Mute
      </label>
      <label htmlFor={`${id}-volume`}>Volume {Math.round(view.volume * 100)} %</label>
      <input
        id={`${id}-volume`}
        type="range"
        min={0}
        max={100}
        step={1}
        value={Math.round(view.volume * 100)}
        onChange={event => settings.setVolume(Number(event.currentTarget.value) / 100)}
      />
    </fieldset>
  );
}
