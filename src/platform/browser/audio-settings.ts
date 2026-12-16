import { z } from 'zod';
import { createStore } from 'zustand/vanilla';

const AudioSettingsSchema = z
  .object({ volume: z.number().finite().min(0).max(1), muted: z.boolean() })
  .strict()
  .readonly();
type Settings = z.infer<typeof AudioSettingsSchema>;
export const AUDIO_SETTINGS_KEY = 'project-x.audio-settings.v1';

export interface AudioSettings {
  getSnapshot(): Settings;
  subscribe(listener: () => void): () => void;
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
}

/** Browser preferences are independent of module content and game saves. */
export function createAudioSettings(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = browserStorage()
): AudioSettings {
  let initial: Settings = Object.freeze({ volume: 1, muted: false });
  try {
    const raw = storage?.getItem(AUDIO_SETTINGS_KEY);
    if (raw) {
      const parsed = AudioSettingsSchema.safeParse(JSON.parse(raw));
      if (parsed.success) initial = parsed.data;
    }
  } catch {
    /* Storage restrictions and corrupt preferences leave the defaults usable. */
  }
  const store = createStore<Settings>(() => initial);
  const update = (candidate: Settings) => {
    const parsed = AudioSettingsSchema.safeParse(candidate);
    if (!parsed.success) return;
    const current = store.getState();
    if (current.volume === candidate.volume && current.muted === candidate.muted) return;
    store.setState(parsed.data, true);
    try {
      storage?.setItem(AUDIO_SETTINGS_KEY, JSON.stringify(parsed.data));
    } catch {
      /* A denied write must not undo the current listening preference. */
    }
  };
  return Object.freeze({
    getSnapshot: store.getState,
    subscribe: (listener: () => void) => store.subscribe(listener),
    setVolume: (volume: number) => update({ ...store.getState(), volume }),
    setMuted: (muted: boolean) => update({ ...store.getState(), muted }),
  });
}

function browserStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}
