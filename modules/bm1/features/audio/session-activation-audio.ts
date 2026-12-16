/** A live accepted load/start hands its confirmation to the revealed scene.
 * This survives entry teardown, but is never reconstructed from saved history. */
import type { SoundPlayer } from '@engine/ui/sound-player';
import type { WorldPublicationSource } from '@engine/ui/world-publication-source';

export function createSessionActivationAudio() {
  let pending: number | null = null;
  let starting = false;
  return Object.freeze({
    start(sound: SoundPlayer, action: () => void) {
      sound.stopAll();
      starting = true;
      try {
        action();
      } finally {
        starting = false;
      }
    },
    observe(source: WorldPublicationSource, sound: SoundPlayer) {
      let before = source.getSnapshot();
      return source.subscribe(next => {
        const previous = before;
        before = next;
        if (!next.world) {
          pending = null;
          return;
        }
        if (next.sessionRevision === previous.sessionRevision) return;
        if (!starting) sound.stopAll();
        pending = next.sessionRevision;
      });
    },
    reveal(source: WorldPublicationSource, sound: SoundPlayer) {
      const current = source.getSnapshot();
      if (pending !== current.sessionRevision) return;
      pending = null;
      if (current.world?.status === 'active') sound.cue('comp2').play();
    },
  });
}
export type SessionActivationAudio = ReturnType<typeof createSessionActivationAudio>;
