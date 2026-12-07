/** Device/autoplay failures and stale promises remain cosmetic scene facts. */
import { describe, expect, it, vi } from 'vitest';
import { createBrowserAudioCue } from '../../src/platform/browser/browser-audio-cue';

describe('owned optional browser audio cue', () => {
  it('creates lazily, pauses a replaced cue, and releases the active one on stop', () => {
    const first = { play: vi.fn(async () => {}), pause: vi.fn() };
    const second = { play: vi.fn(async () => {}), pause: vi.fn() };
    const factory = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
    const cue = createBrowserAudioCue('/game/assets/survey.wav', factory);
    expect(factory).not.toHaveBeenCalled();
    cue.play();
    cue.play();
    expect(first.pause).toHaveBeenCalledOnce();
    expect(second.play).toHaveBeenCalledOnce();
    cue.stop();
    cue.stop();
    expect(second.pause).toHaveBeenCalledOnce();
  });

  it('an absent cue, unavailable device and rejected autoplay never throw into gameplay', async () => {
    const missing = vi.fn();
    createBrowserAudioCue(null, missing).play();
    expect(missing).not.toHaveBeenCalled();
    expect(() =>
      createBrowserAudioCue('cue', () => {
        throw Error('No audio device');
      }).play()
    ).not.toThrow();
    const audio = {
      play: vi.fn(async () => {
        throw Error('Autoplay refused');
      }),
      pause: vi.fn(),
    };
    const cue = createBrowserAudioCue('cue', () => audio as unknown as HTMLAudioElement);
    expect(() => cue.play()).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();
    expect(() => cue.stop()).not.toThrow();
  });

  it('a stale rejected play cannot release a replacement cue', async () => {
    let reject!: (error: Error) => void;
    const first = {
      play: vi.fn(
        () =>
          new Promise<void>((_, failure) => {
            reject = failure;
          })
      ),
      pause: vi.fn(),
    };
    const second = { play: vi.fn(async () => {}), pause: vi.fn() };
    const factory = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
    const cue = createBrowserAudioCue('cue', factory);
    cue.play();
    cue.play();
    reject(Error('Old device failure'));
    await Promise.resolve();
    await Promise.resolve();
    cue.stop();
    expect(second.pause).toHaveBeenCalledOnce();
  });
});
