import { expect, it, vi } from 'vitest';
import { createStartupSequence } from '../../shell/entry/startup-sequence';
import { createFakeSoundPlayer } from '../../tests/fake-sound-player';
import { observeStartupAudio } from './startup-audio';

it('ends intro music when the title begins, stops at synchronous reset, and keeps menu music across animation frames', async () => {
  let now = 0;
  const audio = createFakeSoundPlayer();
  const sequence = createStartupSequence({ now: () => now, prepare: async () => {}, onReset: audio.sound.stopAll });
  const dispose = observeStartupAudio(sequence, audio.sound);
  sequence.artworkReady();
  await vi.waitFor(() => expect(sequence.getSnapshot().progress).toBe(1));
  expect(audio.sound.setMusic).toHaveBeenLastCalledWith('musicintro');
  sequence.skip();
  // The title's own stop ends the intro loop; no further music request is needed.
  expect(audio.sound.stopAll).toHaveBeenCalledOnce();
  expect(audio.sound.setMusic).toHaveBeenCalledTimes(2);
  now = 4000;
  sequence.advance();
  expect(sequence.getSnapshot().phase).toBe('menu-fade');
  expect(audio.sound.stopAll).toHaveBeenCalledTimes(2);
  expect(audio.sound.setMusic).toHaveBeenLastCalledWith('menumusic');
  now += 1000;
  sequence.advance();
  sequence.advance();
  expect(audio.sound.setMusic).toHaveBeenCalledTimes(3);
  sequence.returnToMenu();
  expect(audio.sound.stopAll).toHaveBeenCalledTimes(3);
  expect(audio.sound.setMusic).toHaveBeenLastCalledWith('menumusic');
  dispose();
  expect(audio.sound.setMusic).toHaveBeenLastCalledWith(null);
  sequence.dispose();
});

it('stops everything, then decloaks the title once when the intro is skipped', () => {
  let now = 0;
  const audio = createFakeSoundPlayer();
  const order: string[] = [];
  vi.mocked(audio.sound.stopAll).mockImplementation(() => order.push('stopAll'));
  audio.played.mockImplementation(id => order.push(id));
  const sequence = createStartupSequence({ now: () => now, prepare: async () => {}, onReset: audio.sound.stopAll });
  const dispose = observeStartupAudio(sequence, audio.sound);
  expect(audio.sound.preload).toHaveBeenCalledWith(['cloak', 'musicintro']);
  sequence.artworkReady();
  expect(order).toEqual([]);
  sequence.skip();
  expect(sequence.getSnapshot().phase).toBe('title');
  expect(order).toEqual(['stopAll', 'cloak']);
  now = 1000;
  sequence.advance();
  expect(order).toEqual(['stopAll', 'cloak']);
  now = 4000;
  sequence.advance();
  expect(sequence.getSnapshot().phase).not.toBe('title');
  expect(order).toEqual(['stopAll', 'cloak', 'stopAll']);
  sequence.returnToMenu();
  expect(audio.played).toHaveBeenCalledOnce();
  dispose();
  sequence.dispose();
});

it('decloaks the title when the intro scrolls out on its own', () => {
  let now = 0;
  const audio = createFakeSoundPlayer();
  const sequence = createStartupSequence({ now: () => now, prepare: async () => {} });
  const dispose = observeStartupAudio(sequence, audio.sound);
  sequence.artworkReady();
  now = 60_000;
  sequence.advance();
  expect(sequence.getSnapshot().phase).toBe('intro');
  expect(audio.played).not.toHaveBeenCalled();
  now = 90_000;
  sequence.advance();
  expect(sequence.getSnapshot().phase).toBe('title');
  expect(audio.played.mock.calls).toEqual([['cloak']]);
  dispose();
  sequence.dispose();
});

it('does not decloak when an observer first sees the title already playing', () => {
  const audio = createFakeSoundPlayer();
  const sequence = createStartupSequence({ now: () => 0, prepare: async () => {} });
  sequence.artworkReady();
  sequence.skip();
  const dispose = observeStartupAudio(sequence, audio.sound);
  expect(audio.played).not.toHaveBeenCalled();
  dispose();
  sequence.dispose();
});

it('downloads the intro music only while the intro is still ahead', () => {
  const audio = createFakeSoundPlayer();
  const sequence = createStartupSequence({ now: () => 0, prepare: async () => {} }, 'loading');
  const dispose = observeStartupAudio(sequence, audio.sound);
  expect(audio.sound.preload).toHaveBeenCalledExactlyOnceWith(['cloak']);
  dispose();
  sequence.dispose();
});
