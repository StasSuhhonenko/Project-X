import { describe, expect, it } from 'vitest';
import { createHudController } from './hud-controller';

describe('source HUD navigation and paired presentation frames', () => {
  it('preserves initial mount, closed position, held Q/P ordering and after-movement clauses', () => {
    const hud = createHudController();
    expect(hud.getSnapshot().parentY).toBe(416.6);
    hud.key('p', true);
    hud.key('q', true);
    expect(hud.getSnapshot().menu).toBe(0);
    hud.advance();
    expect(hud.getSnapshot()).toMatchObject({ menu: 1, parentY: 415, section: 'default' });
    hud.advance();
    expect(hud.getSnapshot().parentY).toBe(395);
    hud.key('p', false);
    hud.advance();
    expect(hud.getSnapshot()).toMatchObject({ menu: 0, parentY: 375 });
    hud.releaseKeys();
    hud.advance();
    expect(hud.getSnapshot().parentY).toBe(395);
    hud.advance();
    expect(hud.getSnapshot().parentY).toBe(415);
  });
  it('retains source subpanel-specific closes, P applicability and no-clamp first-pair movement', () => {
    const hud = createHudController();
    hud.advance();
    hud.activate('cargo');
    hud.key('p', true);
    hud.advance(); // Cargo frame3 moves; frame4 dispatches without another move.
    expect(hud.getSnapshot().section).toBe('cargo');
    expect(hud.getSnapshot().parentY).toBe(395);
    hud.advance();
    expect(hud.getSnapshot().parentY).toBe(395);
    hud.releaseKeys();
    Array.from({ length: 8 }).forEach(() => hud.advance());
    expect(hud.getSnapshot().parentY).toBe(315); // Authored cargo overshoot, not universal clamp.
    hud.activate('close-cargo');
    expect(hud.getSnapshot()).toMatchObject({ menu: 1, section: 'default' });
    hud.advance();
    expect(hud.getSnapshot().parentY).toBe(321);
    hud.activate('statistics');
    hud.advance();
    expect(hud.getSnapshot().parentY).toBe(301);
    hud.activate('close-statistics');
    expect(hud.getSnapshot()).toMatchObject({ menu: 1, section: 'default' });
    hud.activate('power');
    const powerEntryY = hud.getSnapshot().parentY;
    hud.advance();
    hud.advance();
    expect(hud.getSnapshot()).toMatchObject({ menu: 1, section: 'power', parentY: powerEntryY });
    hud.activate('close-power');
    expect(hud.getSnapshot()).toMatchObject({ menu: 1, section: 'default' });
  });
  it('applies fleet frame9 Q before its movement and releases held state on disposal boundaries', () => {
    const hud = createHudController();
    hud.advance();
    hud.activate('fleet');
    hud.advance();
    expect(hud.getSnapshot().parentY).toBe(395);
    hud.key('q', true);
    hud.advance(); // Frame10 has no Q.
    expect(hud.getSnapshot()).toMatchObject({ menu: 2, parentY: 375 });
    hud.advance(); // Frame9 Q closes first, movement immediately heads down.
    expect(hud.getSnapshot()).toMatchObject({ menu: 0, section: 'default', parentY: 395 });
    hud.releaseKeys();
    hud.activate('rollover');
    hud.advance();
    expect(hud.getSnapshot().menu).toBe(1);
  });
  it('retains the transformed rollout predicate and isolated immutable ownership', () => {
    const hud = createHudController();
    hud.activate('rollover');
    expect(hud.rollOut(160, 5)).toBe(false);
    expect(hud.rollOut(-160, 5)).toBe(false);
    expect(hud.rollOut(160.1, 20)).toBe(true);
    expect(hud.getSnapshot().menu).toBe(0);
    hud.activate('rollover');
    expect(hud.rollOut(0, 4.9)).toBe(true);
    expect(hud.activate('unavailable')).toBe(false);
    expect(Object.isFrozen(hud.getSnapshot())).toBe(true);
    expect(createHudController().getSnapshot().parentY).toBe(416.6);
  });
});
