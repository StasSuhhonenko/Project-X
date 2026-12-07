/** Source-authenticated cosmetic rules, kept independent of world/save state. */
import { describe, expect, it } from 'vitest';
import { StarFieldDefinitionSchema } from '@engine/content/schemas/star-field';
import { nextRandomInteger } from '@engine/random/seeded-random';
import { requireLocal } from '../../../tests/fixtures/local-evidence';
import spatial from '../public/game/spatial.json';
import raw from '../shell/viewport/sky-data.json';
import { createSunPlacement } from '../shell/viewport/sun-placement';
import { hasRecoveryEvidence } from './recovery-evidence';

const { recover, evaluateSun } = requireLocal('modules/bm1/tools/recover-bm1-sky.cjs') ?? {};

describe('source sky appearance and scene-load placement', () => {
  it.skipIf(!hasRecoveryEvidence)('matches the original compiled sun handler and both star shapes', () => {
    const evidence = recover();
    expect(evidence.data).toEqual(raw);
    expect(evidence.provenance.sun.samples.slice(0, 2).map((sample: { position: unknown }) => sample.position)).toEqual(
      [
        { x: 1, y: 599 },
        { x: 599, y: 1 },
      ]
    );
    expect(() => evaluateSun(Buffer.from([255]), [0, 0, 0, 0])).toThrow();
    expect(() => evaluateSun(Buffer.from([0]), [300, 0, 0, 0])).toThrow('four draws');
  });
  it('uses four ordered draws, remains reproducible and permits source offscreen positions', () => {
    let seed = 42;
    const draws = Array.from({ length: 4 }, () => {
      const next = nextRandomInteger(seed, 300);
      seed = next.state;
      return next.value;
    });
    expect(createSunPlacement(42)).toEqual({ x: draws[0]! - draws[1]! + 300, y: draws[2]! - draws[3]! + 300 });
    const visits = Array.from({ length: 1000 }, (_, i) => createSunPlacement(i * 123457));
    expect(new Set(visits.map(p => `${p.x},${p.y}`)).size).toBeGreaterThan(990);
    expect(visits.every(p => p.x >= 1 && p.x <= 599 && p.y >= 1 && p.y <= 599)).toBe(true);
    expect(visits.some(p => p.y > 450)).toBe(true);
    expect(Object.isFrozen(visits[0])).toBe(true);
    expect(() => createSunPlacement(-1)).toThrow('uint32');
  });
  it('stages equal-sized opaque source stars with white/gray ink and all three original rates', () => {
    const field = StarFieldDefinitionSchema.parse(spatial.starField);
    expect(field.alpha).toBe(1);
    expect(field.stars.every(star => star.radius === 1 && star.polygon?.length === 8)).toBe(true);
    expect(new Set(field.stars.map(star => star.color))).toEqual(new Set([0xffffff, 0x999999]));
    expect([1, 0.5, 0.25].map(rate => field.stars.filter(star => star.parallax === rate).length)).toEqual([6, 5, 6]);
    expect(() =>
      StarFieldDefinitionSchema.parse({ ...field, stars: [{ ...field.stars[0], polygon: [{ x: 100, y: 0 }] }] })
    ).toThrow();
  });
});
