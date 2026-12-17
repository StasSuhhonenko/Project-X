import { expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { createWorldPublicationSource } from '@engine/ui/world-publication-source';
import pack from '../../public/game/module.json';
import { rules } from '../../rules';
import { createFakeSoundPlayer } from '../../tests/fake-sound-player';
import { createSessionActivationAudio } from './session-activation-audio';

it('stops before starting, then confirms once in the revealed scope instead of the retiring entry scope', () => {
  const store = createAppStore(createGameModule(pack, rules));
  const source = createWorldPublicationSource(store);
  const entry = createFakeSoundPlayer();
  const scene = createFakeSoundPlayer();
  const owner = createSessionActivationAudio();
  const unsubscribe = owner.observe(source, entry.sound);
  owner.start(entry.sound, () => {
    expect(entry.sound.stopAll).toHaveBeenCalledOnce();
    store.getState().startGame('earth-officer');
  });
  expect(entry.sound.stopAll).toHaveBeenCalledOnce();
  expect(entry.played).not.toHaveBeenCalled();
  unsubscribe();
  const detach = owner.observe(source, scene.sound);
  owner.reveal(source, scene.sound);
  owner.reveal(source, scene.sound);
  expect(scene.played).toHaveBeenCalledExactlyOnceWith('comp2');
  detach();
});

it('ignores malformed imports and mounted history, but acknowledges an accepted live load', () => {
  const store = createAppStore(createGameModule(pack, rules));
  store.getState().startGame('earth-officer');
  const save = store.getState().captureSaveSnapshot();
  const source = createWorldPublicationSource(store);
  const audio = createFakeSoundPlayer();
  const owner = createSessionActivationAudio();
  const detach = owner.observe(source, audio.sound);
  owner.reveal(source, audio.sound);
  expect(audio.played).not.toHaveBeenCalled();
  expect(() => store.getState().restoreSaveSnapshot({})).toThrow();
  expect(audio.sound.stopAll).not.toHaveBeenCalled();
  store.getState().restoreSaveSnapshot(save);
  expect(audio.sound.stopAll).toHaveBeenCalledOnce();
  owner.reveal(source, audio.sound);
  expect(audio.played).toHaveBeenCalledExactlyOnceWith('comp2');
  detach();
  const replay = owner.observe(source, audio.sound);
  owner.reveal(source, audio.sound);
  expect(audio.played).toHaveBeenCalledOnce();
  replay();
});

it('drops cancelled preparation without replaying confirmation on a later scene', () => {
  const store = createAppStore(createGameModule(pack, rules));
  const source = createWorldPublicationSource(store);
  const audio = createFakeSoundPlayer();
  const owner = createSessionActivationAudio();
  const detach = owner.observe(source, audio.sound);
  owner.start(audio.sound, () => store.getState().startGame('earth-officer'));
  store.getState().returnToMenu();
  owner.reveal(source, audio.sound);
  expect(audio.played).not.toHaveBeenCalled();
  detach();
});
