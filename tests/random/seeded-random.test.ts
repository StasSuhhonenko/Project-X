/** The shared algorithm preserves values while callers own independent streams. */
import { describe, expect, it } from 'vitest';
import { nextRandomInteger, nextRandomUnit } from '../../src/random/seeded-random';

describe('seeded random stream', () => {
  it('preserves the known uint32 sequence and unit normalization', () => {
    let state = 0;
    const steps = Array.from({ length: 5 }, () => {
      const step = nextRandomUnit(state);
      state = step.state;
      return step;
    });

    expect(steps.map(step => step.state)).toEqual([1013904223, 1196435762, 3519870697, 2868466484, 1649599747]);
    expect(steps[0]!.value).toBe(1013904223 / 0x100000000);
    expect(steps.every(step => step.value >= 0 && step.value < 1)).toBe(true);
  });

  it('preserves the four bounded seed-165 encounter draws', () => {
    let state = 165;
    const values = Array.from({ length: 4 }, () => {
      const step = nextRandomInteger(state, 5000);
      state = step.state;
      return step.value;
    });

    expect(values).toEqual([1500, 1223, 3981, 3877]);
    expect(state).toBe(3331036073);
  });

  it('rejects invalid state and bounds without advancing another owner', () => {
    expect(() => nextRandomUnit(-1)).toThrow('uint32');
    expect(() => nextRandomUnit(0x100000000)).toThrow('uint32');
    expect(() => nextRandomInteger(7, 0)).toThrow('positive');
    expect(nextRandomUnit(7)).toEqual(nextRandomUnit(7));
  });
});
