import { describe, expect, it, vi } from 'vitest';
import { AUDIO_SETTINGS_KEY, createAudioSettings } from '../../src/platform/browser/audio-settings';

describe('browser audio preferences', () => {
  it('validates read preferences, persists named actions and preserves unchanged identity', () => {
    const storage = { getItem: vi.fn(() => '{"volume":0.4,"muted":true}'), setItem: vi.fn() };
    const settings = createAudioSettings(storage);
    expect(storage.getItem).toHaveBeenCalledWith(AUDIO_SETTINGS_KEY);
    const initial = settings.getSnapshot();
    settings.setVolume(0.4);
    expect(settings.getSnapshot()).toBe(initial);
    const listener = vi.fn();
    const unsubscribe = settings.subscribe(listener);
    settings.setMuted(false);
    settings.setVolume(0.9);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(storage.setItem).toHaveBeenLastCalledWith(AUDIO_SETTINGS_KEY, '{"volume":0.9,"muted":false}');
    unsubscribe();
    [NaN, Infinity, -0.1, 1.1].forEach(value => settings.setVolume(value));
    expect(settings.getSnapshot()).toEqual({ volume: 0.9, muted: false });
    expect(listener).toHaveBeenCalledTimes(2);
  });
  it.each(['no json', '{"volume":2,"muted":true}', '{"volume":0.5}', '{"volume":0.5,"muted":false,"foreign":1}'])(
    'defaults invalid persisted content: %s',
    raw => {
      expect(createAudioSettings({ getItem: () => raw, setItem() {} }).getSnapshot()).toEqual({
        volume: 1,
        muted: false,
      });
    }
  );
  it('retains usable in-memory actions when reads and writes throw', () => {
    const settings = createAudioSettings({
      getItem() {
        throw Error('Denied');
      },
      setItem() {
        throw Error('Quota');
      },
    });
    expect(() => {
      settings.setMuted(true);
      settings.setVolume(0.2);
    }).not.toThrow();
    expect(settings.getSnapshot()).toEqual({ volume: 0.2, muted: true });
  });
});
