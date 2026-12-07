import { describe, expect, it } from 'vitest';
import { ConstructionSiteVisualSchema } from '../../src/content/schemas/game-module';
import {
  interpolateAffineMatrix,
  prepareAffineInterpolation,
  prepareConstructionTimeline,
  type AffineMatrixBuffer,
} from '../../src/rendering/shared/construction-timeline';

describe('affine interpolation', () => {
  const from = [1, 0, 0, 1, 2, -4] as const;
  const to = [0, 1, -1, 0, 10, 8] as const;
  const scratch: AffineMatrixBuffer = [0, 0, 0, 0, 0, 0];

  it('returns exact authored endpoints and samples translation into caller-owned storage', () => {
    const blend = prepareAffineInterpolation(from, to);
    expect(interpolateAffineMatrix(blend, 0, scratch)).toBe(from);
    expect(interpolateAffineMatrix(blend, 1, scratch)).toBe(to);
    expect(interpolateAffineMatrix(blend, 0.25, scratch)).toBe(scratch);
    expect(scratch.slice(4)).toEqual([4, -1]);
  });

  it('preserves both axis lengths through pure rotation', () => {
    const [a, b, c, d] = interpolateAffineMatrix(prepareAffineInterpolation(from, to), 0.5, scratch);
    expect(a).toBeCloseTo(Math.SQRT1_2);
    expect(b).toBeCloseTo(Math.SQRT1_2);
    expect(c).toBeCloseTo(-Math.SQRT1_2);
    expect(d).toBeCloseTo(Math.SQRT1_2);
    expect(Math.hypot(a, b)).toBeCloseTo(1);
    expect(Math.hypot(c, d)).toBeCloseTo(1);
  });

  it('takes the shortest arc across the angle boundary', () => {
    const blend = prepareAffineInterpolation([-1, 1, 0, 1, 0, 0], [-1, -1, 0, 1, 0, 0]);
    const [a, b, c, d] = interpolateAffineMatrix(blend, 0.5, scratch);
    expect(a).toBeCloseTo(-Math.SQRT2);
    expect(b).toBeCloseTo(0);
    expect(c).toBeCloseTo(0);
    expect(d).toBeCloseTo(1);
  });

  it('preserves reflection while interpolating unequal axis lengths', () => {
    const blend = prepareAffineInterpolation([1, 0, 0, -2, 0, 0], [0, 3, 4, 0, 0, 0]);
    const [a, b, c, d] = interpolateAffineMatrix(blend, 0.5, scratch);
    expect(a).toBeCloseTo(2 * Math.SQRT1_2);
    expect(b).toBeCloseTo(2 * Math.SQRT1_2);
    expect(c).toBeCloseTo(3 * Math.SQRT1_2);
    expect(d).toBeCloseTo(-3 * Math.SQRT1_2);
    expect(a * d - b * c).toBeCloseTo(-6);
  });

  it('uses the visible direction for an axis growing from or shrinking to zero', () => {
    const blend = prepareAffineInterpolation([0, 0, 2, 2, 0, 0], [-2, 2, 0, 0, 0, 0]);
    const [a, b, c, d] = interpolateAffineMatrix(blend, 0.5, scratch);
    expect(a).toBeCloseTo(-1);
    expect(b).toBeCloseTo(1);
    expect(c).toBeCloseTo(1);
    expect(d).toBeCloseTo(1);
  });
});

describe('construction timeline', () => {
  it('prepares only changing motion slots with a matching image and an adjacent authored frame', () => {
    const cart = 'assets/cart.svg';
    const flare = 'assets/flare.svg';
    const nativeSize = { width: 10, height: 10 };
    const placement = (image: string, x: number) => ({ image, matrix: [1, 0, 0, 1, x, 0] });
    const { animation } = ConstructionSiteVisualSchema.parse({
      image: 'assets/scaffold.png',
      nativeSize,
      animation: {
        frameRate: 13,
        artwork: [cart, flare].map(image => ({ image, nativeSize })),
        layers: [
          { keyframes: [{ duration: 6, tweenKind: 'none', samples: [[placement(cart, 0)]] }] },
          {
            keyframes: [
              { duration: 2, tweenKind: 'none', samples: [[placement(cart, 0)]] },
              {
                duration: 2,
                tweenKind: 'motion',
                samples: [
                  [placement(cart, 2), placement(cart, 1), placement(flare, 1), placement(cart, 7)],
                  [placement(cart, 4), placement(flare, 2), placement(flare, 1)],
                ],
              },
              { duration: 1, tweenKind: 'shape', samples: [[placement(cart, 6)]] },
              { duration: 1, tweenKind: 'motion', samples: [[placement(cart, 8)]] },
            ],
          },
        ],
      },
    });
    const { layers, blendingFrames } = prepareConstructionTimeline(animation!);
    expect(blendingFrames).toEqual([false, false, true, true, false, false]);
    const { frames, slotCount } = layers[1]!;
    expect(slotCount).toBe(4);
    expect(frames[0]!.slots[0]!.placement).toBe(frames[1]!.slots[0]!.placement);
    expect(frames[2]!.slots.map(slot => slot.blend?.to[4])).toEqual([4, undefined, undefined, undefined]);
    expect(frames[3]!.slots[0]!.blend?.to[4]).toBe(6);
  });

  it('keeps an interval stepped when independent axis arcs would mirror the artwork mid-blend', () => {
    const image = 'assets/cart.svg';
    const nativeSize = { width: 10, height: 10 };
    // Both endpoints have positive determinants (1 and 5), but blending the
    // axes over their own shortest arcs passes through a negative one.
    const crossing = [
      [1, 0, 1, 1, 0, 0],
      [-2, 1, -1, -2, 0, 0],
    ];
    // An ordinary quarter turn keeps its handedness and still blends.
    const turning = [
      [1, 0, 0, 1, 0, 0],
      [0, 1, -1, 0, 0, 0],
    ];
    const prepare = ([from, to]: number[][]) =>
      prepareConstructionTimeline(
        ConstructionSiteVisualSchema.parse({
          image: 'assets/scaffold.png',
          nativeSize,
          animation: {
            frameRate: 13,
            artwork: [{ image, nativeSize }],
            layers: [
              {
                keyframes: [
                  { duration: 1, tweenKind: 'motion', samples: [[{ image, matrix: from }]] },
                  { duration: 1, tweenKind: 'none', samples: [[{ image, matrix: to }]] },
                ],
              },
            ],
          },
        }).animation!
      ).layers[0]!.frames[0]!.slots[0]!.blend;
    expect(prepare(crossing)).toBeUndefined();
    expect(prepare(turning)).toBeDefined();
  });
});
