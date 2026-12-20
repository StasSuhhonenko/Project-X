import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAudioSettings } from '../../src/platform/browser/audio-settings';
import { createBrowserAudio } from '../../src/platform/browser/browser-audio';
import { createTestAudio, flushAudio } from '../fixtures/browser-audio';

afterEach(() => vi.unstubAllGlobals());

describe('shared browser audio', () => {
  it('creates lazily, decodes while suspended and drops pre-gesture effects without replay', async () => {
    const f = createTestAudio();
    const scope = f.audio.createScope();
    const cue = scope.cue('/tone.wav');
    expect(f.createContext).not.toHaveBeenCalled();
    scope.preload(['/tone.wav', '/tone.wav']);
    cue.play();
    await flushAudio();
    expect(f.context.decodeAudioData).toHaveBeenCalledOnce();
    expect(f.sources).toHaveLength(0);
    f.gesture(false);
    expect(f.context.resume).not.toHaveBeenCalled();
    f.gesture();
    await flushAudio();
    expect(f.sources).toHaveLength(0);
    f.audio.dispose();
  });

  it('schedules the first clicked effect while resume is pending and shares buffers across scopes', async () => {
    const f = createTestAudio();
    f.context.resume.mockImplementation(() => new Promise(() => {}));
    f.gesture();
    const cue = f.audio.createScope().cue('/tone.wav');
    cue.play();
    cue.play();
    f.audio.createScope().cue('/tone.wav').play();
    await flushAudio();
    expect(f.context.resume).toHaveBeenCalledOnce();
    expect(f.fetch).toHaveBeenCalledOnce();
    expect(f.sources).toHaveLength(3);
    expect(f.sources.every(node => node.start.mock.calls.length === 1)).toBe(true);
    expect(f.sources.every(node => node.stop.mock.calls.length === 0)).toBe(true);
    cue.stop();
    expect(f.sources[0]!.stop).toHaveBeenCalledOnce();
    expect(f.sources[1]!.stop).toHaveBeenCalledOnce();
    expect(f.sources[2]!.stop).not.toHaveBeenCalled();
    f.sources[2]!.onended!();
    expect(f.sources[2]!.disconnect).toHaveBeenCalledOnce();
    f.audio.dispose();
    expect(f.sources[2]!.stop).not.toHaveBeenCalled();
  });

  it('owns one music loop, replaces pending requests and leaves a new owner intact', async () => {
    const f = createTestAudio();
    const old = f.audio.createScope();
    old.setMusic('/old.wav');
    old.setMusic('/old.wav');
    old.setMusic('/menu.wav');
    await flushAudio();
    expect(f.sources).toHaveLength(1);
    expect(f.sources[0]!.loop).toBe(true);
    expect(f.context.resume).not.toHaveBeenCalled();
    old.setMusic('/menu.wav');
    const next = f.audio.createScope();
    next.setMusic('/game.wav');
    old.dispose();
    await flushAudio();
    expect(f.sources).toHaveLength(2);
    expect(f.sources[0]!.stop).toHaveBeenCalledOnce();
    expect(f.sources[1]!.stop).not.toHaveBeenCalled();
    next.setMusic(null);
    expect(f.sources[1]!.stop).toHaveBeenCalledOnce();
    f.audio.dispose();
  });

  it('applies master gain and mute to current sources without resetting music', async () => {
    const f = createTestAudio();
    f.audio.createScope().setMusic('/music.wav');
    await flushAudio();
    f.settings.setVolume(0.35);
    expect(f.gain.gain.value).toBe(0.35);
    f.settings.setMuted(true);
    expect(f.gain.gain.value).toBe(0);
    f.settings.setVolume(0.7);
    expect(f.gain.gain.value).toBe(0);
    f.settings.setMuted(false);
    expect(f.gain.gain.value).toBe(0.7);
    expect(f.sources[0]!.stop).not.toHaveBeenCalled();
    f.audio.dispose();
  });

  it('cancels pending plays at cue, scope and global stop, permitting later explicit plays', async () => {
    const f = createTestAudio();
    f.gesture();
    const scope = f.audio.createScope();
    const cue = scope.cue('/tone.wav');
    cue.play();
    cue.stop();
    await flushAudio();
    expect(f.sources).toHaveLength(0);
    cue.play();
    scope.stopAll();
    await flushAudio();
    expect(f.sources).toHaveLength(0);
    scope.setMusic('/music.wav');
    scope.stopAll();
    await flushAudio();
    expect(f.sources).toHaveLength(0);
    cue.play();
    await flushAudio();
    expect(f.sources).toHaveLength(1);
    scope.dispose();
    cue.play();
    scope.setMusic('/music.wav');
    await flushAudio();
    expect(f.sources).toHaveLength(1);
    expect(f.sources[0]!.stop).toHaveBeenCalledOnce();
    f.audio.dispose();
  });

  it('does not start late decode results after disposal and releases listeners, gain and context once', async () => {
    const f = createTestAudio();
    f.gesture();
    let finish!: (buffer: AudioBuffer) => void;
    f.context.decodeAudioData.mockImplementation(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );
    const scope = f.audio.createScope();
    scope.cue('/tone.wav').play();
    await flushAudio();
    f.audio.dispose();
    f.audio.dispose();
    finish({} as AudioBuffer);
    await flushAudio();
    expect(f.sources).toHaveLength(0);
    expect(f.context.close).toHaveBeenCalledOnce();
    expect(f.gain.disconnect).toHaveBeenCalledOnce();
    expect(f.target.removeEventListener).toHaveBeenCalledTimes(4);
    f.settings.setVolume(0.2);
    expect(f.gain.gain.value).toBe(1);
  });

  it('retries refused resume on a later trusted gesture without queuing effects', async () => {
    const f = createTestAudio();
    f.context.resume.mockRejectedValueOnce(new Error('Denied'));
    f.audio.createScope().preload(['/tone.wav']);
    f.gesture();
    await flushAudio();
    f.gesture(true, 'keydown');
    await flushAudio();
    expect(f.context.resume).toHaveBeenCalledTimes(2);
    f.audio.dispose();
  });

  it('asks again on the touch release when the press left resume pending', async () => {
    const f = createTestAudio();
    f.context.resume.mockImplementationOnce(() => new Promise<void>(() => {}));
    f.audio.createScope().setMusic('/music.mp3');
    await flushAudio();
    f.gesture(true, 'pointerdown');
    f.gesture(true, 'pointerup');
    await flushAudio();
    expect(f.context.resume).toHaveBeenCalledTimes(2);
    expect(f.context.state).toBe('running');
    f.audio.dispose();
  });

  it('drops effects on a context that stays suspended long after the gesture', async () => {
    const f = createTestAudio();
    f.context.resume.mockImplementation(() => new Promise<void>(() => {}));
    const cue = f.audio.createScope().cue('/tone.wav');
    f.gesture();
    f.clock.now = 5000;
    cue.play();
    await flushAudio();
    expect(f.sources).toHaveLength(0);
    f.audio.dispose();
  });

  it('forgets a network failure so the next play fetches again', async () => {
    const f = createTestAudio();
    f.gesture();
    f.fetch.mockRejectedValueOnce(new Error('offline'));
    const cue = f.audio.createScope().cue('/tone.wav');
    cue.play();
    await flushAudio();
    expect(f.sources).toHaveLength(0);
    cue.play();
    await flushAudio();
    expect(f.fetch).toHaveBeenCalledTimes(2);
    expect(f.sources).toHaveLength(1);
    f.audio.dispose();
  });

  it('also unlocks on a touch release, where mobile browsers grant activation', async () => {
    const f = createTestAudio();
    f.audio.createScope().preload(['/tone.wav']);
    await flushAudio();
    f.gesture(true, 'touchend');
    expect(f.context.resume).toHaveBeenCalledOnce();
    f.audio.dispose();
  });

  it('contains decode failures and caches them instead of retrying every shot', async () => {
    const f = createTestAudio();
    f.gesture();
    f.context.decodeAudioData.mockRejectedValue(new Error('Bad media'));
    const cue = f.audio.createScope().cue('/broken.wav');
    cue.play();
    await flushAudio();
    cue.play();
    await flushAudio();
    expect(f.fetch).toHaveBeenCalledOnce();
    expect(f.sources).toHaveLength(0);
    f.audio.dispose();
  });

  it('is inert without Web Audio and removes activation listeners before any context exists', () => {
    vi.stubGlobal('AudioContext', undefined);
    const audio = createBrowserAudio(createAudioSettings(null), { activationTarget: null });
    const scope = audio.createScope();
    expect(() => {
      scope.cue('/tone.wav').play();
      scope.preload(['/tone.wav']);
      scope.setMusic('/music.wav');
      audio.dispose();
    }).not.toThrow();
    const f = createTestAudio();
    f.audio.dispose();
    expect(f.createContext).not.toHaveBeenCalled();
    expect(f.target.removeEventListener).toHaveBeenCalledTimes(4);
  });

  it('cancels owned fetches at app disposal without making shared preload scene-owned', async () => {
    const f = createTestAudio();
    const fetch = vi.fn((_url: string, _init?: RequestInit) => new Promise<Response>(() => {}));
    const audio = createBrowserAudio(f.settings, {
      createContext: f.createContext,
      fetch: fetch as typeof globalThis.fetch,
      activationTarget: null,
    });
    const scope = audio.createScope();
    scope.preload(['/tone.wav']);
    await flushAudio();
    const signal = fetch.mock.calls[0]![1]!.signal!;
    scope.dispose();
    expect(signal.aborted).toBe(false);
    audio.dispose();
    expect(signal.aborted).toBe(true);
    f.audio.dispose();
  });

  it('treats unsuccessful HTTP responses as silence without decoding', async () => {
    const f = createTestAudio();
    f.gesture();
    f.fetch.mockResolvedValue({ ok: false } as Response);
    f.audio.createScope().cue('/missing.wav').play();
    await flushAudio();
    expect(f.context.decodeAudioData).not.toHaveBeenCalled();
    expect(f.sources).toHaveLength(0);
    f.audio.dispose();
  });

  it('contains source setup failures and attempts all cleanup even when a node stop throws', async () => {
    const f = createTestAudio();
    f.gesture();
    f.context.createBufferSource.mockImplementationOnce(() => {
      throw Error('Device unavailable');
    });
    const cue = f.audio.createScope().cue('/tone.wav');
    cue.play();
    await flushAudio();
    expect(f.sources).toHaveLength(0);
    cue.play();
    cue.play();
    await flushAudio();
    f.sources[0]!.stop.mockImplementation(() => {
      throw Error('Already stopped');
    });
    expect(() => f.audio.dispose()).not.toThrow();
    expect(f.sources[0]!.disconnect).toHaveBeenCalledOnce();
    expect(f.sources[1]!.stop).toHaveBeenCalledOnce();
    expect(f.context.close).toHaveBeenCalledOnce();
  });

  describe('whether sound awaits the first input', () => {
    afterEach(() => vi.useRealTimers());

    it('answers false at once when the context already runs or a gesture started it', async () => {
      const running = createTestAudio();
      running.context.state = 'running';
      await expect(running.audio.soundAwaitsInput()).resolves.toBe(false);
      running.audio.dispose();
      const touched = createTestAudio();
      touched.gesture();
      await expect(touched.audio.soundAwaitsInput()).resolves.toBe(false);
      touched.audio.dispose();
    });

    it('answers true when the browser keeps the context suspended, and cleans up its listener', async () => {
      vi.useFakeTimers();
      const f = createTestAudio();
      const answer = f.audio.soundAwaitsInput();
      expect(f.createContext).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(499);
      let settled = false;
      void answer.then(() => (settled = true));
      await vi.advanceTimersByTimeAsync(0);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await expect(answer).resolves.toBe(true);
      expect(f.context.removeEventListener).toHaveBeenCalledOnce();
      f.audio.dispose();
    });

    it('answers false as soon as the context starts, including after input during the wait', async () => {
      vi.useFakeTimers();
      const f = createTestAudio();
      const answer = f.audio.soundAwaitsInput();
      f.gesture();
      await expect(answer).resolves.toBe(false);
      expect(f.context.removeEventListener).toHaveBeenCalledOnce();
      f.audio.dispose();
    });

    it('still answers true when earlier input left the context suspended', async () => {
      vi.useFakeTimers();
      const f = createTestAudio();
      // A touch press asks to resume without the browser's permission, and a
      // refused resume rejects; both leave the context suspended.
      f.context.resume.mockImplementation(() => Promise.reject(Error('Not allowed')));
      f.gesture();
      const answer = f.audio.soundAwaitsInput();
      f.gesture(true, 'pointerup');
      await vi.advanceTimersByTimeAsync(500);
      await expect(answer).resolves.toBe(true);
      f.audio.dispose();
    });

    it('answers a pending check with false when the service is disposed', async () => {
      vi.useFakeTimers();
      const f = createTestAudio();
      const answer = f.audio.soundAwaitsInput();
      f.audio.dispose();
      await expect(answer).resolves.toBe(false);
      expect(f.context.removeEventListener).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('answers false without an audio device', async () => {
      const f = createTestAudio();
      f.createContext.mockImplementation(() => {
        throw Error('No device');
      });
      await expect(f.audio.soundAwaitsInput()).resolves.toBe(false);
      f.audio.dispose();
    });
  });
});
