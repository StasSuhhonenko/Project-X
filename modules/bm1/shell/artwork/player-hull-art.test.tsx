/** One hull registration serves UI-24 death and UI-21 departure. Coverage must
 * equal flight coverage (the Defiant/Steamrunner defect), registrations must
 * agree with the flight manifest, and reviewed per-hull source facts hold. */
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import pack from '../../public/game/module.json';
import spatial from '../../public/game/spatial.json';
import { hasRecoveryEvidence } from '../../tests/recovery-evidence';
import { playerHull, playerHullArt, PlayerHullArtSchema, PlayerHullImage, type PlayerHull } from './player-hull-art';
import raw from './player-hull-art.json';
import { runtimeAssetPaths } from './runtime-assets';

type Visual = {
  entityDefinitionId: number;
  image: string;
  nativeSize: { width: number; height: number };
  pivot: { x: number; y: number };
  scale?: number;
  axisScale?: { x: number; y: number };
  playerScale?: number;
};
const shipIds = new Set(pack.content.entityDefinitions.filter(d => d.category === 'ship').map(d => d.id));
const flightHulls = (Object.values(spatial.visuals.entities) as Visual[]).filter(v =>
  shipIds.has(v.entityDefinitionId)
);
const published = (hull: PlayerHull) =>
  readFileSync(new URL(`../../public/game/${runtimeAssetPaths[hull.image]}`, import.meta.url));
const media = (id: number) => readFileSync(new URL(`../../../../analysis/bm1/media/Media-${id}.png`, import.meta.url));

describe('player hull art shared by death and departure', () => {
  it('covers exactly the hulls that can fly, including purchased Steamrunner and Defiant', () => {
    expect(playerHullArt.hulls.map(h => h.definitionId)).toEqual(
      flightHulls.map(v => v.entityDefinitionId).sort((a, b) => a - b)
    );
    expect(playerHull(1)).toBeDefined();
    expect(playerHull(34)).toBeDefined();
    // Purchase preflight refuses ships without a flight sprite (hull 53), so they
    // have no registration; presentations fail closed for them.
    expect(playerHull(53)).toBeUndefined();
  });
  it('re-derives every registration from the flight manifest without drift', () => {
    flightHulls.forEach(visual => {
      const hull = playerHull(visual.entityDefinitionId)!;
      const scaleX = visual.axisScale?.x ?? visual.scale ?? 1;
      const scaleY = visual.axisScale?.y ?? visual.scale ?? 1;
      const { width, height } = visual.nativeSize;
      expect(runtimeAssetPaths[hull.image]).toBe(visual.image);
      expect([hull.width, hull.height]).toEqual([width, height]);
      expect(hull.matrix.slice(0, 4)).toEqual([scaleX, 0, 0, scaleY]);
      // Twip-rounded translation stays within half a twip of the pivot form.
      expect(Math.abs(hull.matrix[4] + visual.pivot.x * width * scaleX)).toBeLessThanOrEqual(0.025);
      expect(Math.abs(hull.matrix[5] + visual.pivot.y * height * scaleY)).toBeLessThanOrEqual(0.025);
      expect(hull.playerScale).toBe(visual.playerScale);
    });
  });
  it.skipIf(!hasRecoveryEvidence).each([
    // [definition, media, width, height, raw Symbol10 matrix]
    [1, 349, 57, 73, [58637, 0, 0, 58637, -500, -653]],
    [7, 1, 16, 26, [65536, 0, 0, 65536, -160, -260]],
    [16, 329, 52, 61, [39334, 0, 0, 39334, -322, -266]],
    [18, 18, 14, 20, [65536, 0, 0, 65536, -131, -180]],
    [29, 33, 22, 27, [55827, 0, 0, 55827, -191, -225]],
    [31, 20, 69, 135, [65536, 0, 0, 65536, -721, -1030]],
    [34, 14, 28, 33, [53705, 0, 0, 53705, -220, -290]],
    [39, 13, 25, 22, [65536, 0, 0, 65536, -261, -260]],
  ] as const)('hull%s paints original Media%s at its authenticated Symbol10 registration', (id, mediaId, w, h, m) => {
    const hull = playerHull(id)!;
    expect(published(hull).equals(media(mediaId))).toBe(true);
    expect([hull.width, hull.height]).toEqual([w, h]);
    expect(hull.matrix).toEqual([m[0] / 65536, m[1] / 65536, m[2] / 65536, m[3] / 65536, m[4] / 20, m[5] / 20]);
  });
  it('rejects duplicate registrations and freezes data', () => {
    expect(() => PlayerHullArtSchema.parse({ hulls: [...raw.hulls, raw.hulls[0]] })).toThrow(/Duplicate/);
    expect(Object.isFrozen(playerHull(34)!.matrix)).toBe(true);
  });
  it('paints the hull child under the recorded Symbol2 parent', () => {
    const markup = renderToStaticMarkup(<PlayerHullImage hull={playerHull(34)!} parent={[1, 0, 0, 1, 300, 225]} />);
    expect(markup).toContain('transform="matrix(1 0 0 1 300 225)"');
    expect(markup).toContain('data-player-hull="34"');
    expect(markup).toContain(
      'width="28" height="33" transform="matrix(0.8194732666015625 0 0 0.8194732666015625 -11 -14.5)"'
    );
    expect(markup).toContain('href="/game/assets/ships/defiant-class.png"');
  });
});
