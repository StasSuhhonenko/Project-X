/** Source-backed star recovery and boundary cases; no original files are changed. */
import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { StarFieldDefinitionSchema } from '@engine/content/schemas/star-field';
import { advanceStar, createStarFieldHistory, type StarState } from '@engine/rendering/pixi/star-field-history';
import { requireLocal } from '../../../tests/fixtures/local-evidence';
import staged from '../public/game/module.json';
import spatial from '../public/game/spatial.json';
import { rules } from '../rules';
import { hasRecoveryEvidence } from './recovery-evidence';

const { readStarInstance, recoverStarField } = requireLocal('modules/bm1/tools/recover-bm1-stars.cjs') ?? {};
const { streams } = requireLocal('modules/bm1/tools/inspect-bm1.cjs') ?? {};
const page: Buffer = streams?.find((stream: { name: string }) => stream.name === 'Page 1')?.data;
const definition = StarFieldDefinitionSchema.parse(spatial.starField);
const full = definition.stars[0]!;
const bounds = { width: 600, height: 450 };
const prior: StarState = { x: 100, y: 100, rotationDegrees: 0, scaleY: full.initialScale, respawned: false };
const motion = { x: 8, y: -4, speedPerFrame: -20, rotationDegrees: 30, flightMode: 'warp' as const };

describe('recovered navigation stars', () => {
  it.skipIf(!hasRecoveryEvidence)('recovers all named instances, including per-instance differences in star3', () => {
    const evidence = recoverStarField();
    expect(evidence.stars).toHaveLength(17);
    expect(evidence.stars[0]).toMatchObject({
      name: 'star1',
      symbolId: 1,
      position: { x: 31, y: 169.15 },
      parallax: 1,
    });
    expect(evidence.stars[1]).toMatchObject({ name: 'star3', parallax: 0.25, stretches: false });
    expect(evidence.stars[11]).toMatchObject({ name: 'star3', parallax: 0.25, stretches: true });
    expect(evidence.stars[16]).toMatchObject({ name: 'star3', position: { x: 316.05, y: 15.15 } });
    const script = page.subarray(844, 844 + 662).toString('latin1');
    const corrupt = Buffer.from(page);
    corrupt[751] = 0;
    expect(() => readStarInstance(corrupt, 841, script)).toThrow('header');
    expect(() => readStarInstance(page, 841, 'wrong handler')).toThrow('preserved source');
    expect(() => readStarInstance(page.subarray(0, 850), 841, script)).toThrow();
  });

  it('uses full, half and quarter movement and preserves stopped transforms', () => {
    const offsets = [0, 3, 1].map(index =>
      advanceStar(prior, definition.stars[index]!, motion, bounds, 'random-edge', () => 0)
    );
    expect(offsets.map(star => [star.x, star.y])).toEqual([
      [108, 96],
      [104, 98],
      [102, 99],
    ]);
    expect(advanceStar(prior, full, { ...motion, speedPerFrame: 0 }, bounds, 'random-edge', () => 0)).toEqual(prior);
  });

  it.each([
    [-1, 70, 600, 225],
    [601, 70, 0, 225],
    [70, -1, 300, 450],
    [70, 451, 300, 0],
    [-1000, -1000, 600, 225],
    [1000, 1000, 0, 225],
  ])('respawns (%s,%s) at the opposite edge with ordered corner handling', (x, y, expectedX, expectedY) => {
    const random = vi.fn(() => 0.5);
    const star = advanceStar({ ...prior, x, y }, full, { ...motion, speedPerFrame: 0 }, bounds, 'random-edge', random);
    expect(star).toMatchObject({ x: expectedX, y: expectedY, respawned: true });
    expect(random).toHaveBeenCalledTimes(1);
  });

  it('retains exact edge coordinates and rejects an invalid random source', () => {
    const random = vi.fn(() => 0.5);
    const edge = advanceStar(
      { ...prior, x: 600, y: 450 },
      full,
      { ...motion, speedPerFrame: 0 },
      bounds,
      'random-edge',
      random
    );
    expect(edge).toMatchObject({ x: 600, y: 450, respawned: false });
    expect(random).not.toHaveBeenCalled();
    expect(() =>
      advanceStar({ ...prior, x: -1 }, full, { ...motion, speedPerFrame: 0 }, bounds, 'random-edge', () => 1)
    ).toThrow('random source');
  });

  it('stretches strictly below -25 and preserves the per-instance no-stretch exception', () => {
    const step = (speed: number) =>
      advanceStar(prior, full, { ...motion, speedPerFrame: speed }, bounds, 'random-edge', () => 0);
    expect(step(-25).scaleY).toBe(1);
    expect(step(-25.01).scaleY).toBe(30);
    const quarter = definition.stars[1]!;
    expect(advanceStar(prior, quarter, { ...motion, speedPerFrame: -40 }, bounds, 'random-edge', () => 0).scaleY).toBe(
      full.initialScale
    );
    expect(advanceStar(step(-40), full, { ...motion, speedPerFrame: 0 }, bounds, 'random-edge', () => 0).scaleY).toBe(
      30
    );
  });

  it('divides the stretching threshold by the selected zoom', () => {
    const atThreshold = advanceStar(
      prior,
      full,
      { ...motion, speedPerFrame: -12.5, zoom: 2 },
      bounds,
      'random-edge',
      () => 0
    );
    const beyondThreshold = advanceStar(
      prior,
      full,
      { ...motion, speedPerFrame: -12.6, zoom: 2 },
      bounds,
      'random-edge',
      () => 0
    );
    expect(atThreshold.scaleY).toBe(1);
    expect(beyondThreshold.scaleY).toBe(30);
    const impulseAtMaximumZoom = advanceStar(
      prior,
      full,
      { ...motion, speedPerFrame: -20, zoom: 4, flightMode: 'impulse' },
      bounds,
      'random-edge',
      () => 0
    );
    expect(impulseAtMaximumZoom.scaleY).toBe(1);
    // Preserve the reported speed-30 impulse boundary even though ordinary
    // Saber acceleration currently caps at 20 in the maximum-zoom scene.
    const reportedImpulse = advanceStar(
      prior,
      full,
      { ...motion, speedPerFrame: -30, zoom: 4, flightMode: 'impulse' },
      bounds,
      'random-edge',
      () => 0
    );
    expect(reportedImpulse.scaleY).toBe(1);
  });

  it('keeps the zoomed Saber unstretched while allowing the Vulcan ship to warp', () => {
    const module = createGameModule(staged, rules);
    const simulateAtMaximumZoom = (startId: string) => {
      const store = createAppStore(module);
      store.getState().startGame(startId);
      const history = createStarFieldHistory(definition, bounds, store.getState().world!);
      const tick = (accelerate: boolean, zoomOut = false) => {
        store.getState().advanceWorld({ accelerate, decelerate: false, turnLeft: false, turnRight: false, zoomOut });
        history.advance(store.getState().world!);
      };
      tick(false, true);
      tick(false, true);
      Array.from({ length: 18 }).forEach(() => tick(true));
      return { player: store.getState().world!.entities[0], stars: history.sample(1) };
    };
    const saber = simulateAtMaximumZoom('earth-officer');
    expect(saber.player).toMatchObject({ motion: { speedPerFrame: -20, flightMode: 'impulse' } });
    expect(saber.stars.filter((_, index) => definition.stars[index]!.stretch).every(star => star.scaleY === 1)).toBe(
      true
    );
    const vulcan = simulateAtMaximumZoom('vulcan-explorer');
    expect(vulcan.player).toMatchObject({ motion: { flightMode: 'warp' } });
    expect(vulcan.stars.filter((_, index) => definition.stars[index]!.stretch).some(star => star.scaleY === 30)).toBe(
      true
    );
  });
});
