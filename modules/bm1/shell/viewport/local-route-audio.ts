import type { LocalRouteObjectFacts } from '@engine/features/travel/local-route-rules';
import { createBrowserAudioCue } from '@engine/platform/browser/browser-audio-cue';
import { specialLocationArt } from '../../features/travel/local-travel-content';
import { runtimeAssetUrl } from '../artwork/runtime-assets';

/** A restored opening sequence is a baseline, never a request to replay sound. */
export function createLocalRouteAudio(
  initial: readonly LocalRouteObjectFacts[] | null | undefined,
  initialVisit: string | null,
  cue = createBrowserAudioCue(runtimeAssetUrl(specialLocationArt.wormhole.openingSound))
) {
  const sequences = (objects: typeof initial) =>
    new Map(objects?.map(({ object }) => [object.id, object.openingSequence]));
  let observed = sequences(initial);
  let visit = initialVisit;
  return {
    observe(objects: typeof initial, nextVisit: string | null, enabled: boolean) {
      const next = sequences(objects);
      if (enabled && visit === nextVisit)
        next.forEach((sequence, id) => {
          const prior = observed.get(id);
          if (prior !== undefined && sequence > prior) cue.play();
        });
      if (visit !== nextVisit) cue.stop();
      observed = next;
      visit = nextVisit;
    },
    dispose: cue.stop,
  };
}
