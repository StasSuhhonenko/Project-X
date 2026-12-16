import type { SoundPlayer } from '@engine/ui/sound-player';
import type { StartupSequence } from '../../shell/entry/startup-sequence';

/** Phase changes, not animation frames or menu subroutes, own music requests. */
export function observeStartupAudio(sequence: StartupSequence, sound: SoundPlayer) {
  let requested: string | null | undefined;
  const observe = () => {
    const phase = sequence.getSnapshot().phase;
    const next =
      phase === 'intro' || phase === 'title'
        ? 'musicintro'
        : phase === 'menu-fade' || phase === 'menu'
          ? 'menumusic'
          : null;
    if (requested === next) return;
    requested = next;
    sound.setMusic(next);
  };
  observe();
  const unsubscribe = sequence.subscribe(observe);
  return () => {
    unsubscribe();
    sound.setMusic(null);
  };
}
