import { expect, it } from 'vitest';
import { createSceneSound } from '../../src/app/scene-sound';
import { createTestAudio, flushAudio } from '../fixtures/browser-audio';

it('keeps handles inert before reveal and after replacement, while effect replay uses a fresh scope', async () => {
  const f = createTestAudio();
  f.gesture();
  const lifetime = createSceneSound(f.audio, { tone: 'assets/tone.wav' });
  const cue = lifetime.player.cue('tone');
  cue.play();
  lifetime.player.preload(['tone']);
  lifetime.player.setMusic('tone');
  expect(f.createContext).not.toHaveBeenCalled();
  lifetime.activate();
  lifetime.player.preload(['tone']);
  cue.play();
  await flushAudio();
  expect(f.sources).toHaveLength(1);
  lifetime.deactivate();
  lifetime.activate();
  cue.play();
  await flushAudio();
  expect(f.sources).toHaveLength(2);
  expect(f.fetch).toHaveBeenCalledOnce();
  lifetime.deactivate();
  const next = createSceneSound(f.audio, { tone: 'assets/tone.wav' });
  next.activate();
  next.player.setMusic('tone');
  cue.play();
  lifetime.player.stopAll();
  next.player.cue('unknown').play();
  next.player.cue('toString').play();
  await flushAudio();
  expect(f.sources).toHaveLength(3);
  expect(f.sources[2]!.stop).not.toHaveBeenCalled();
  next.deactivate();
  f.audio.dispose();
});

it('asks the shared audio whether sound awaits input without needing an active scope', async () => {
  const f = createTestAudio();
  f.context.state = 'running';
  const lifetime = createSceneSound(f.audio);
  await expect(lifetime.player.soundAwaitsInput()).resolves.toBe(false);
  expect(f.createContext).toHaveBeenCalledOnce();
  expect(f.sources).toHaveLength(0);
  f.audio.dispose();
  await expect(createSceneSound(undefined).player.soundAwaitsInput()).resolves.toBe(false);
});
