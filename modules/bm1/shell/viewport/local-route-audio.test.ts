import { describe, expect, it, vi } from 'vitest';
import type { LocalRouteObjectFacts } from '@engine/features/travel/local-route-rules';
import { createLocalRouteAudio } from './local-route-audio';

const objects = (openingSequence: number) =>
  [{ object: { id: 'wormhole', aperturePercent: 100, openingSequence } }] as LocalRouteObjectFacts[];
describe('local route opening audio', () => {
  it('baselines saved sequences and plays only new openings within the attached visit', () => {
    const cue = { play: vi.fn(), stop: vi.fn() };
    const audio = createLocalRouteAudio(objects(7), 'planet-a', cue);
    audio.observe(objects(7), 'planet-a', true);
    expect(cue.play).not.toHaveBeenCalled();
    audio.observe(objects(8), 'planet-a', true);
    audio.observe(objects(8), 'planet-a', true);
    expect(cue.play).toHaveBeenCalledOnce();
    audio.observe(objects(9), 'planet-a', false);
    audio.observe(objects(9), 'planet-a', true);
    expect(cue.play).toHaveBeenCalledOnce();
    audio.observe(objects(0), 'planet-a', true);
    audio.observe(objects(1), 'planet-a', true);
    expect(cue.play).toHaveBeenCalledTimes(2);
    audio.observe(objects(10), 'planet-b', true);
    expect(cue.play).toHaveBeenCalledTimes(2);
    expect(cue.stop).toHaveBeenCalledOnce();
    audio.observe(objects(11), 'planet-b', true);
    expect(cue.play).toHaveBeenCalledTimes(3);
    audio.dispose();
    expect(cue.stop).toHaveBeenCalledTimes(2);
    const restored = createLocalRouteAudio(objects(11), 'planet-b', cue);
    restored.observe(objects(11), 'planet-b', true);
    expect(cue.play).toHaveBeenCalledTimes(3);
    restored.observe(null, 'planet-c', true);
    restored.dispose();
  });
});
