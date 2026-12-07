/**
 * BM1 hull-damage mask: fresh FLA recovery reproduces the reviewed evidence,
 * and the published view policy is exactly that evidence, converted into
 * outline/hole regions.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PixiSpatialConfigurationSchema } from '@engine/rendering/pixi/configuration';
import { damageMaskFrameNumber, damageMaskPlacement } from '@engine/rendering/shared/damage-mask';
import { requireLocal } from '../../../tests/fixtures/local-evidence';
import spatialData from '../public/game/spatial.json';
import { hasRecoveryEvidence } from './recovery-evidence';

const { recover } = requireLocal('modules/bm1/tools/recover-bm1-damage-mask.cjs') ?? {};
const spatial = PixiSpatialConfigurationSchema.parse(spatialData);
const evidence = hasRecoveryEvidence ? recover() : undefined;
const mask = spatial.visuals.damageMask!;

describe('BM1 damage mask recovery', () => {
  it.skipIf(!hasRecoveryEvidence)('reproduces the reviewed evidence from the original FLA', () => {
    expect(evidence).toEqual(JSON.parse(readFileSync('analysis/bm1/DAMAGE_MASK_RECOVERY.json', 'utf8')));
  });

  it.skipIf(!hasRecoveryEvidence)('decodes both damagepic placements and the compiled clip depth', () => {
    expect(
      evidence.instances.map((item: { stream: string; libraryReference: number }) => [
        item.stream,
        item.libraryReference,
      ])
    ).toEqual([
      ['Symbol 2', 280],
      ['Symbol 12', 281],
    ]);
    expect(evidence.instances.map((item: { rawMatrix: number[] }) => item.rawMatrix)).toEqual([
      [33722, 0, 0, 33722, 1, 2],
      [33722, 0, 0, 33722, 5, -65],
    ]);
    expect(evidence.reference.clipDepth).toBe(6);
  });

  it.skipIf(!hasRecoveryEvidence)('has five filled frames per mask, with progressively more contours', () => {
    const counts = (role: 'player' | 'npc') =>
      evidence.frames[role].map((frame: { contours: unknown[] }) => frame.contours.length);
    expect(counts('player')).toEqual([1, 2, 3, 4, 4]);
    expect(counts('npc')).toEqual([1, 2, 3, 4, 4]);
  });
});

describe('BM1 published damage mask policy', () => {
  it('publishes the source 20 % step, origins, paddings and bounds rule', () => {
    expect(mask.percentPerFrame).toBe(20);
    expect(mask.player).toMatchObject({ origin: { x: 0.05, y: 0.1 }, paddingPixels: 10, boundsFrame: 'current' });
    expect(mask.actors).toMatchObject({ origin: { x: 0.25, y: -3.25 }, paddingPixels: 15, boundsFrame: 'first' });
  });

  it.skipIf(!hasRecoveryEvidence)('keeps every evidence contour except zero-area slivers', () => {
    (['player', 'npc'] as const).forEach(role => {
      const published = role === 'player' ? mask.player! : mask.actors!;
      published.frames.forEach((frame, index) => {
        const source = evidence.frames[role][index];
        expect(frame.bounds).toEqual(source.bounds);
        const kept = frame.regions.flatMap(region => [region.outline, ...region.holes]);
        kept.forEach(contour => expect(source.contours).toContainEqual(contour));
      });
    });
    expect(mask.player!.frames.map(frame => frame.regions[0]!.holes.length)).toEqual([0, 1, 2, 3, 3]);
  });

  it('cuts a 60 x 80 hull at the source thresholds and fits it with 10 px padding', () => {
    expect([100, 80, 60, 40, 20].map(percent => damageMaskFrameNumber(percent, 5, mask.percentPerFrame))).toEqual([
      1, 2, 3, 4, 5,
    ]);
    const frame1 = mask.player!.frames[0]!.bounds;
    const placement = damageMaskPlacement(mask.player!, 1, { width: 60, height: 80 });
    expect(placement.scaleX * (frame1.right - frame1.left)).toBeCloseTo(70, 9);
    expect(placement.scaleY * (frame1.bottom - frame1.top)).toBeCloseTo(90, 9);
  });
});
