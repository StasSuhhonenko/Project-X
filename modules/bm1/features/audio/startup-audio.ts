import type { SoundPlayer } from '@engine/ui/sound-player';
import type { StartupSequence } from '../../shell/entry/startup-sequence';

/** Phase changes, not animation frames or menu subroutes, own music requests. */
export function observeStartupAudio(sequence: StartupSequence, sound: SoundPlayer) {
  let requested: string | null | undefined;
  const observe = () => {
    const next = musicForPhase(sequence.getSnapshot().phase);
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

/** Intro music runs through the title; menu music starts with the menu fade. */
function musicForPhase(phase: ReturnType<StartupSequence['getSnapshot']>['phase']) {
  if (phase === 'intro' || phase === 'title') return 'musicintro';
  if (phase === 'menu-fade' || phase === 'menu') return 'menumusic';
  return null;
}
