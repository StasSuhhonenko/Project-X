import { describe, expect, it } from 'vitest';
import { createPresentationTiming } from '../../src/rendering/shared/presentation-timing';

describe('spatial presentation timing', () => {
  it('holds the last drawn fraction through freeze and requests one rebase on release', () => {
    const timing = createPresentationTiming();
    timing.didDraw(0.4);
    const frozen = { worldFrozen: true };
    expect(timing.sample(0.9, frozen).alpha).toBe(0.4);
    expect(timing.sample(0.1, frozen).alpha).toBe(0.4);
    expect(timing.sample(1).alpha).toBe(0.4); // capture/visibility draws have no host frame
    const resumed = { worldFrozen: false };
    expect(timing.sample(0.2, resumed)).toEqual({ alpha: 0.2, rebaseHistory: true });
    expect(timing.sample(0.3, resumed).rebaseHistory).toBe(false);
  });

  it('passes the running fraction through while the world advances and publishes only drawn samples', () => {
    const timing = createPresentationTiming();
    timing.didDraw(0.6);
    expect(timing.sample(0.1, { worldFrozen: false })).toEqual({ alpha: 0.1, rebaseHistory: false });
    expect(timing.lastDrawnAlpha()).toBe(0.6); // a sample alone does not publish a draw
    timing.didDraw(0.1);
    expect(timing.sample(0.7, { worldFrozen: true }).alpha).toBe(0.1);
  });
});
