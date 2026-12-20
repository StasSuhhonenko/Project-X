import type { SoundPlayer } from '@engine/ui/sound-player';
import type { StartupSequence } from '../../shell/entry/startup-sequence';

type StartupPhase = ReturnType<StartupSequence['getSnapshot']>['phase'];

/** Phase changes, not animation frames or menu subroutes, own music requests. */
export function observeStartupAudio(sequence: StartupSequence, sound: SoundPlayer) {
  let requested: string | null | undefined;
  let phase: StartupPhase | undefined;
  const decloak = sound.cue('cloak');
  // While the intro is still ahead, its music downloads during the preloader
  // and any launch screen, so it can start with the intro text on a slow
  // connection. Returns to the menu never play the intro.
  const introAhead = ['preloader', 'launch'].includes(sequence.getSnapshot().phase);
  sound.preload(introAhead ? ['cloak', 'musicintro'] : ['cloak']);
  const observe = () => {
    const current = sequence.getSnapshot().phase;
    // The title segment begins when the intro scrolls out or is skipped. Its
    // first frame (Page 3 frame 16) stops every sound, which ends the intro
    // music, and then starts the title's decloak. The reset at the end of the
    // title stops the decloak if it is still playing. An observer that mounts
    // mid-title has not seen the segment begin and stays silent.
    if (phase !== undefined && phase !== 'title' && current === 'title') {
      sound.stopAll();
      requested = null;
      decloak.play();
    }
    phase = current;
    const next = musicForPhase(current);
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

/** Intro music plays only during the intro; menu music starts with the menu fade. */
function musicForPhase(phase: StartupPhase) {
  if (phase === 'intro') return 'musicintro';
  if (phase === 'menu-fade' || phase === 'menu') return 'menumusic';
  return null;
}
