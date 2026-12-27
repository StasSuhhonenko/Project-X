import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startupContent } from './startup-content';
import { StartupPresentation } from './startup-presentation';
import { createStartupSequence, selectStartupView } from './startup-sequence';

const titleMs = Math.ceil(((startupContent.resetFrame - startupContent.titleStartFrame) * 1000) / startupContent.fps);
function fixture() {
  vi.useFakeTimers();
  let resolve!: () => void;
  let reject!: () => void;
  let progress!: (fraction: number) => void;
  const prepare = vi.fn((report: (fraction: number) => void) => {
    progress = report;
    return new Promise<void>((yes, no) => {
      resolve = yes;
      reject = no;
    });
  });
  const cursor = vi.fn();
  const sequence = createStartupSequence({ now: Date.now, prepare, onSourceCursorAttach: cursor });
  const advance = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    sequence.advance();
  };
  return {
    sequence,
    advance,
    prepare,
    cursor,
    resolve: () => resolve(),
    reject: () => reject(),
    progress: (fraction: number) => progress(fraction),
  };
}
afterEach(() => vi.useRealTimers());

describe('original startup sequence', () => {
  it('asks about sound once the artwork is ready and starts the intro when sound is free', async () => {
    vi.useFakeTimers();
    let answer!: (awaits: boolean) => void;
    const soundAwaitsInput = vi.fn(() => new Promise<boolean>(resolve => (answer = resolve)));
    const prepare = vi.fn(() => Promise.resolve());
    const sequence = createStartupSequence({ now: Date.now, prepare, soundAwaitsInput });
    expect(soundAwaitsInput).not.toHaveBeenCalled();
    sequence.artworkReady();
    sequence.artworkReady();
    expect(soundAwaitsInput).toHaveBeenCalledOnce();
    // The download screen stays until the browser's answer arrives.
    expect(sequence.getSnapshot().phase).toBe('preloader');
    answer(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(sequence.getSnapshot().phase).toBe('intro');
    expect(prepare).toHaveBeenCalledOnce();
    expect(sequence.launch()).toBe(false);
  });

  it('holds on the launch screen without timing or preparing until the player engages', async () => {
    vi.useFakeTimers();
    const prepare = vi.fn(() => Promise.resolve());
    const sequence = createStartupSequence({ now: Date.now, prepare, soundAwaitsInput: async () => true });
    sequence.artworkReady();
    await vi.advanceTimersByTimeAsync(0);
    expect(sequence.getSnapshot().phase).toBe('launch');
    const markup = renderToStaticMarkup(createElement(StartupPresentation, { sequence }));
    expect(markup).toContain('aria-label="Engage"');
    expect(markup).toContain('data-source-control="36965"');
    expect(markup).toContain('startup-title-left.svg');
    expect(markup).toContain('bm1-launch-stars');
    expect(markup).not.toContain('bm1-startup-preloader');
    await vi.advanceTimersByTimeAsync(10000);
    sequence.advance();
    expect(sequence.getSnapshot()).toMatchObject({ phase: 'launch', elapsedMs: 0 });
    expect(sequence.skip()).toBe(false);
    expect(prepare).not.toHaveBeenCalled();
    expect(sequence.launch('a')).toBe(false);
    expect(sequence.launch()).toBe(true);
    expect(sequence.getSnapshot()).toMatchObject({ phase: 'intro', elapsedMs: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(prepare).toHaveBeenCalledOnce();
    expect(sequence.launch()).toBe(false);
  });

  it('starts the intro when the sound check fails', async () => {
    const sequence = createStartupSequence({
      now: Date.now,
      prepare: () => Promise.resolve(),
      soundAwaitsInput: () => Promise.reject(new Error('no answer')),
    });
    sequence.artworkReady();
    await vi.waitFor(() => expect(sequence.getSnapshot().phase).toBe('intro'));
  });

  it('never asks about sound on a return through loading', () => {
    const soundAwaitsInput = vi.fn(async () => true);
    const sequence = createStartupSequence(
      { now: Date.now, prepare: () => Promise.resolve(), soundAwaitsInput },
      'loading'
    );
    sequence.artworkReady();
    expect(soundAwaitsInput).not.toHaveBeenCalled();
    expect(sequence.getSnapshot().phase).toBe('loading');
  });

  it('publishes the complete ordered sequence even when loading is already complete', async () => {
    const f = fixture();
    const phases = [f.sequence.getSnapshot().phase];
    const unsubscribe = f.sequence.subscribe(() => {
      const phase = f.sequence.getSnapshot().phase;
      if (phases.at(-1) !== phase) phases.push(phase);
    });
    f.sequence.artworkReady();
    await f.advance(0);
    f.resolve();
    await f.advance(0);
    f.sequence.skip();
    await f.advance(titleMs);
    await f.advance(1000);
    expect(phases).toEqual(['preloader', 'intro', 'title', 'loading', 'menu-fade', 'menu']);
    unsubscribe();
  });

  it('interpolates the two title copies and preserves their distinct disappearance frames', () => {
    const titles = (sourceFrame: number) =>
      selectStartupView({
        phase: 'title',
        elapsedMs: ((sourceFrame - startupContent.titleStartFrame) * 1000) / startupContent.fps,
        failed: false,
        progress: 0,
      }).titles;
    expect(titles(16).map(title => title.alpha)).toEqual([0, 0]);
    expect(titles(36.5).map(title => title.alpha)).toEqual([0.5, 0.5]);
    expect(titles(36.5).map(title => title.x)).toEqual([3.5, 9.5]);
    expect(titles(48).map(title => title.alpha)).toEqual([1, 1]);
    expect(titles(54.5).map(title => title.alpha)).toEqual([0.5, 0]);
    expect(titles(57).map(title => title.alpha)).toEqual([0, 0]);
  });

  it('keeps slideshow blank spans, source fades and its original loop', () => {
    const slide = (sourceFrame: number) =>
      selectStartupView({
        phase: 'intro',
        elapsedMs: ((sourceFrame - 1) * 1000) / startupContent.fps,
        failed: false,
        progress: 0,
      });
    expect(slide(1).slide).toBeUndefined();
    expect(slide(13).slideAlpha).toBeCloseTo(0.5);
    expect(slide(16).slide).toBe('startup-slide-1.svg');
    expect(slide(83).slide).toBeUndefined();
    expect(slide(90).slide).toBe('startup-slide-2.svg');
    expect(slide(640).slide).toBeUndefined();
    expect(slide(655).slide).toBe('startup-slide-1.svg');
  });

  it('waits only for actual artwork readiness, then prepares gameplay during the intro', async () => {
    const f = fixture();
    await f.advance(10000);
    expect(f.sequence.getSnapshot().phase).toBe('preloader');
    expect(f.prepare).not.toHaveBeenCalled();
    f.sequence.artworkReady();
    await f.advance(0);
    expect(f.sequence.getSnapshot().phase).toBe('intro');
    expect(f.prepare).toHaveBeenCalledTimes(1);
    f.sequence.artworkReady();
    expect(f.prepare).toHaveBeenCalledTimes(1);
  });

  it('scrolls one pixel per source frame with fractional display interpolation and exits below -10', async () => {
    const f = fixture();
    f.sequence.artworkReady();
    await f.advance(500);
    expect(selectStartupView(f.sequence.getSnapshot()).introY).toBe(1083.5);
    await f.advance((1100 * 1000) / 13 - 500);
    expect(f.sequence.getSnapshot().phase).toBe('intro');
    await f.advance(1);
    expect(f.sequence.getSnapshot().phase).toBe('title');
  });

  it.each([undefined, ' ', 'Enter'])('skips the intro with %s and preserves title timing', async key => {
    const f = fixture();
    expect(f.sequence.skip(key)).toBe(false);
    f.sequence.artworkReady();
    await f.advance(0);
    expect(f.sequence.skip('Escape')).toBe(false);
    expect(f.sequence.skip(key)).toBe(true);
    await f.advance(titleMs - 1);
    expect(f.sequence.getSnapshot().phase).toBe('title');
    expect(f.cursor).not.toHaveBeenCalled();
    await f.advance(1);
    expect(f.cursor).toHaveBeenCalledTimes(1);
    expect(f.sequence.getSnapshot().phase).toBe('loading');
  });

  it('moves loading labels only with completed work and exits without a padded timer', async () => {
    const f = fixture();
    f.sequence.artworkReady();
    await f.advance(0);
    f.sequence.skip();
    await f.advance(titleMs);
    expect(selectStartupView(f.sequence.getSnapshot()).loading.text).toBe('Ship/Station Data');
    await f.advance(60000);
    expect(selectStartupView(f.sequence.getSnapshot()).loading.text).toBe('Ship/Station Data');
    startupContent.labels.forEach((label, index) => {
      f.progress(index / startupContent.labels.length);
      expect(selectStartupView(f.sequence.getSnapshot()).loading).toEqual(label);
    });
    f.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.sequence.getSnapshot().phase).toBe('menu-fade');
    await f.advance(Math.ceil((startupContent.menuFadeFrames * 1000) / 13) - 1);
    expect(f.sequence.getSnapshot().phase).toBe('menu-fade');
    await f.advance(1);
    expect(f.sequence.getSnapshot().phase).toBe('menu');
  });

  it('passes through reset immediately when preparation already finished during the intro', async () => {
    const f = fixture();
    f.sequence.artworkReady();
    await f.advance(0);
    f.resolve();
    await f.advance(0);
    expect(f.sequence.getSnapshot().phase).toBe('intro');
    f.sequence.skip();
    await f.advance(titleMs);
    expect(f.sequence.getSnapshot().phase).toBe('menu-fade');
    expect(f.cursor).toHaveBeenCalledTimes(1);
  });

  it('retains a failed preparation for retry without replaying the intro or title', async () => {
    const f = fixture();
    f.sequence.artworkReady();
    await f.advance(0);
    f.reject();
    await f.advance(0);
    f.sequence.skip();
    await f.advance(titleMs);
    expect(f.sequence.getSnapshot()).toMatchObject({ phase: 'loading', failed: true });
    f.sequence.retry();
    await f.advance(0);
    expect(f.prepare).toHaveBeenCalledTimes(2);
    expect(f.sequence.getSnapshot().failed).toBe(false);
    f.resolve();
    await f.advance(0);
    expect(f.sequence.getSnapshot().phase).toBe('menu-fade');
  });

  it('routes Options Return and remounted terminal exits through reset with cached preparation', async () => {
    const f = fixture();
    f.sequence.returnToMenu();
    await f.advance(0);
    expect(f.sequence.getSnapshot().phase).toBe('loading');
    expect(f.cursor).toHaveBeenCalledTimes(1);
    f.resolve();
    await f.advance(0);
    await f.advance(1000);
    expect(f.sequence.getSnapshot().phase).toBe('menu');
    f.sequence.returnToMenu();
    expect(f.sequence.getSnapshot().phase).toBe('menu-fade');
    expect(f.cursor).toHaveBeenCalledTimes(2);
    expect(f.prepare).toHaveBeenCalledTimes(1);
  });

  it('replays the intro from the settled menu only, then returns through title and reset', async () => {
    const f = fixture();
    expect(f.sequence.restartIntro()).toBe(false);
    f.sequence.artworkReady();
    await f.advance(0);
    expect(f.sequence.restartIntro()).toBe(false);
    f.resolve();
    f.sequence.skip();
    await f.advance(titleMs);
    expect(f.sequence.getSnapshot().phase).toBe('menu-fade');
    expect(f.sequence.restartIntro()).toBe(false);
    await f.advance(1000);
    expect(f.sequence.getSnapshot().phase).toBe('menu');
    expect(f.sequence.restartIntro()).toBe(true);
    expect(f.sequence.getSnapshot()).toMatchObject({ phase: 'intro', elapsedMs: 0 });
    // A second activation while the intro plays changes nothing.
    expect(f.sequence.restartIntro()).toBe(false);
    expect(f.sequence.skip()).toBe(true);
    await f.advance(titleMs);
    expect(f.sequence.getSnapshot().phase).toBe('menu-fade');
    // Gameplay data is never prepared twice.
    expect(f.prepare).toHaveBeenCalledTimes(1);
    f.sequence.dispose();
  });

  it('ignores stale preparation and display callbacks after disposal', async () => {
    const f = fixture();
    f.sequence.artworkReady();
    await f.advance(0);
    f.sequence.dispose();
    const before = f.sequence.getSnapshot();
    f.progress(0.5);
    f.resolve();
    await f.advance(100000);
    f.sequence.returnToMenu();
    expect(f.sequence.getSnapshot()).toBe(before);
  });

  it('renders source vector download art and the source intro mask, with an accessible skip target', async () => {
    const f = fixture();
    const preloader = renderToStaticMarkup(createElement(StartupPresentation, { sequence: f.sequence }));
    expect(preloader).toContain('<svg');
    expect(preloader).not.toContain('Loading…');
    f.sequence.artworkReady();
    await f.advance(1000);
    const intro = renderToStaticMarkup(createElement(StartupPresentation, { sequence: f.sequence }));
    expect(intro).toContain('aria-label="Skip intro"');
    expect(intro).toContain('mask="url(#bm1-intro-text)"');
    expect(intro).toContain('translate(0 1077)');
  });
});
