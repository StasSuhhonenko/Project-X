import { describe, expect, it } from 'vitest';
import { blendFrames, displayedStep, stepToward } from './frame-step';

describe('authored frame step', () => {
  it.each([
    [20, 100, 20, 40],
    [80, 0, 20, 60],
    [90, 100, 20, 100],
    [10, 0, 20, 0],
    [100, 100, 20, 100],
  ])('moves %s toward %s by %s to %s', (current, target, step, expected) => {
    expect(stepToward(current, target, step)).toBe(expected);
  });
});

describe('displayed frame step', () => {
  it.each([
    [-0.5, 90],
    [0, 90],
    [0.5, 95],
    [1, 100],
    [1.5, 100],
  ])('draws fraction %s at %s using the clamped next authored value', (fraction, expected) => {
    expect(displayedStep(90, 100, 20, fraction)).toBe(expected);
  });

  it('also blends toward a lower target', () => {
    expect(displayedStep(10, 0, 20, 0.5)).toBe(5);
  });
});

describe('blended authored frames', () => {
  it('draws between two committed values in either direction, clamping the fraction', () => {
    expect(blendFrames(415, 395, 0.25)).toBe(410);
    expect(blendFrames(282, 321, 0.5)).toBe(301.5);
    expect(blendFrames(415, 395, -1)).toBe(415);
    expect(blendFrames(415, 395, 2)).toBe(395);
    expect(blendFrames(321, 321, 0.7)).toBe(321);
  });
});
