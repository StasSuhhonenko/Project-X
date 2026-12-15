import { describe, expect, it, vi } from 'vitest';
import { createCargoPodEffects } from './cargo-pod-effects';
import { createCargoPodModel } from './cargo-pod-model';

describe('discarded cargo presentation', () => {
  it.each([
    [0, 0, 0],
    [0, 0.9, -1],
    [0.9, 0, 1],
    [0.9, 0.9, 0],
  ])('retains the difference-of-two-draws distribution (%s, %s)', (a, b, drift) => {
    const random = vi
      .fn()
      .mockReturnValueOnce(0.9)
      .mockReturnValueOnce(0)
      .mockReturnValueOnce(a)
      .mockReturnValueOnce(b);
    const model = createCargoPodModel(random);
    model.spawn(5, { x: 10, y: 20 });
    model.advance(15, { x: 14, y: 26 }, 2);
    expect(random).toHaveBeenCalledTimes(4);
    expect(model.sample(15)).toEqual({
      x: 296 + drift * 10,
      y: 192 + drift * 10,
      rotationDegrees: 100,
      alpha: 0.9,
    });
  });
  it('fades over 100 frames, replaces the old pod and clears without replay', () => {
    const model = createCargoPodModel(() => 0);
    const camera = { x: 0, y: 0 };
    model.spawn(0, camera);
    expect(model.sample(99)?.alpha).toBeCloseTo(0.01);
    expect(model.sample(100)).toBeNull();
    model.spawn(100, camera);
    expect(model.sample(100)?.alpha).toBe(1);
    model.clear();
    expect(model.sample(101)).toBeNull();
  });
  it('keeps accumulated scroll when zoom changes and interpolates each new interval', () => {
    const model = createCargoPodModel(() => 0);
    model.spawn(0, { x: 0, y: 0 });
    model.advance(1, { x: 10, y: 20 }, 1);
    expect(model.sample(1)).toMatchObject({ x: 288, y: 175 });
    model.advance(1, { x: 10, y: 20 }, 2);
    expect(model.sample(1)).toMatchObject({ x: 288, y: 175 });
    model.advance(2, { x: 20, y: 40 }, 2);
    expect(model.sample(1.5)).toMatchObject({ x: 285.5, y: 170 });
    expect(model.sample(2)).toMatchObject({ x: 283, y: 165 });
    model.advance(3, { x: 30, y: 60 }, 1);
    expect(model.sample(2.5)).toMatchObject({ x: 278, y: 155 });
    expect(model.sample(3)).toMatchObject({ x: 273, y: 145 });
  });
  it('samples captures without extra draws and disposes listeners', () => {
    const random = vi.fn(() => 0.5);
    const model = createCargoPodModel(random);
    const effects = createCargoPodEffects();
    const unsubscribe = effects.subscribe(spawn => (spawn ? model.spawn(0, { x: 0, y: 0 }) : model.clear()));
    effects.spawn();
    model.advance(10, { x: 1, y: 2 }, 1);
    const capture = () => model.sample(10);
    expect(capture()).toEqual(capture());
    expect(random).toHaveBeenCalledTimes(4);
    effects.clear();
    expect(capture()).toBeNull();
    unsubscribe();
    effects.spawn();
    expect(capture()).toBeNull();
    effects.dispose();
  });
});
