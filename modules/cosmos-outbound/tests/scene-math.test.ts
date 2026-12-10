import { describe, expect, it } from 'vitest';
import {
  bubbleOpacity,
  CHORD_ARRIVAL_SECONDS,
  chordEffect,
  easeViewWidth,
  minimumSizeScale,
  pickNearest,
  targetViewWidth,
} from '../shell/scene/scene-math';

describe('system view presentation', () => {
  it('uses the travel scale and eases without overshooting or depending on frame rate', () => {
    expect(targetViewWidth('docked')).toBe(5_000);
    expect(targetViewWidth('manoeuvre')).toBe(5_000);
    expect(targetViewWidth('rail-approach')).toBe(5_000);
    expect(targetViewWidth('cruise')).toBe(50_000);
    expect(targetViewWidth('rail')).toBe(40_000);
    expect(targetViewWidth('port-transit')).toBe(5_000);
    const once = easeViewWidth(5_000, 250_000, 1);
    const twice = easeViewWidth(easeViewWidth(5_000, 250_000, 0.5), 250_000, 0.5);
    expect(once).toBeCloseTo(twice);
    expect(once).toBeGreaterThan(5_000);
    expect(once).toBeLessThan(250_000);
    expect(easeViewWidth(250_000, 5_000, 1)).toBeGreaterThan(5_000);
    expect(easeViewWidth(5_000, 250_000, 0)).toBe(5_000);
  });

  it('keeps true size nearby and guarantees a minimum pixel footprint far away', () => {
    expect(minimumSizeScale(100, 32, 1)).toBe(1);
    const metresPerPixel = 250_000 / 1_000;
    const scale = minimumSizeScale(20, 28, metresPerPixel);
    expect(scale).toBe(350);
    expect((20 * scale) / metresPerPixel).toBe(28);
    expect(minimumSizeScale(400, 32, metresPerPixel)).toBe(20);
  });

  it('picks the nearest visible centre within 30 CSS pixels and never picks while docked', () => {
    const objects = [
      { id: 'hidden', x: 0, y: 0, radius: 0, visible: false },
      { id: 'farther', x: 20, y: 0, radius: 0, visible: true },
      { id: 'nearest', x: 10, y: 0, radius: 0, visible: true },
    ];
    expect(pickNearest(objects, 0, 0)).toBe('nearest');
    expect(pickNearest(objects, 0, 0, true)).toBeNull();
    expect(pickNearest(objects, 100, 100)).toBeNull();
    expect(pickNearest([], 0, 0)).toBeNull();
    expect(pickNearest([{ id: 'edge', x: 30, y: 0, radius: 0, visible: true }], 0, 0)).toBe('edge');
    expect(pickNearest([{ id: 'outside', x: 30.01, y: 0, radius: 0, visible: true }], 0, 0)).toBeNull();
  });

  it('picks a large object anywhere within its displayed footprint', () => {
    const station = { id: 'station', x: 0, y: 0, radius: 70, visible: true };
    expect(pickNearest([station], 65, 0)).toBe('station');
    expect(pickNearest([station], 71, 0)).toBeNull();
  });

  it('forms the bubble only in the final approach second and dissolves after the catch', () => {
    const approach = {
      mode: 'rail-approach',
      railId: 'rail',
      direction: 1,
      stationIndex: 0,
      originPosition: { x: 0, y: 0 },
      originHeading: 0,
    } as const;
    expect(bubbleOpacity({ ...approach, elapsedSeconds: 3.9 }, 5, Infinity)).toBe(0);
    expect(bubbleOpacity({ ...approach, elapsedSeconds: 4.5 }, 5, Infinity)).toBeCloseTo(0.5);
    expect(bubbleOpacity({ ...approach, elapsedSeconds: 5 }, 5, Infinity)).toBe(1);
    expect(bubbleOpacity({ mode: 'rail', railId: 'rail', direction: -1 }, 5, Infinity)).toBe(1);
    expect(bubbleOpacity({ mode: 'cruise' }, 5, 0)).toBe(1);
    expect(bubbleOpacity({ mode: 'cruise' }, 5, 0.3)).toBeCloseTo(0.5);
    expect(bubbleOpacity({ mode: 'cruise' }, 5, 0.6)).toBe(0);
    expect(bubbleOpacity({ mode: 'manoeuvre' }, 5, Infinity)).toBe(0);
  });

  it('opens the brane before covering the system change, then closes it in reverse after arrival', () => {
    const transit = (elapsedSeconds: number) =>
      chordEffect({ mode: 'port-transit', portId: 'port', elapsedSeconds }, 2, Infinity);
    expect(transit(0)).toEqual({ grid: 0, throat: 0, sink: 0, fade: 0 });
    const opening = transit(0.6);
    expect(opening.grid).toBe(1);
    expect(opening.throat).toBeGreaterThan(0);
    expect(opening.fade).toBe(0);
    expect(transit(1.2).fade).toBe(0);
    expect(transit(2)).toEqual({ grid: 1, throat: 1, sink: 1, fade: 1 });
    const arrived = (age: number) => chordEffect({ mode: 'manoeuvre' }, 2, age);
    expect(arrived(0)).toEqual({ grid: 1, throat: 1, sink: 1, fade: 1 });
    expect(arrived(0.3 * CHORD_ARRIVAL_SECONDS).fade).toBe(0);
    expect(arrived(0.3 * CHORD_ARRIVAL_SECONDS).throat).toBeGreaterThan(0);
    expect(arrived(CHORD_ARRIVAL_SECONDS)).toEqual({ grid: 0, throat: 0, sink: 0, fade: 0 });
    expect(arrived(Infinity)).toEqual({ grid: 0, throat: 0, sink: 0, fade: 0 });
  });
});
