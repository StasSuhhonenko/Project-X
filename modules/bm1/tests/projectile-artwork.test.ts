/** Source-authenticated projectile composition and stable hit registration. */
import { describe, expect, it } from 'vitest';
import { requireLocal } from '../../../tests/fixtures/local-evidence';
import gameplay from '../public/game/module.json';
import spatial from '../public/game/spatial.json';
import { hasRecoveryEvidence } from './recovery-evidence';

const { recover } = requireLocal('modules/bm1/tools/recover-bm1-weapon-families.cjs') ?? {};
const evidence = hasRecoveryEvidence ? recover() : undefined;
describe('complete projectile bitmap recovery', () => {
  it.skipIf(!hasRecoveryEvidence)('recovers 2/4/3 placements and exactly one in every other graphic frame', () => {
    evidence.graphics.forEach((graphic: any) => {
      expect(graphic.bitmaps).toHaveLength(({ 12: 2, 20: 4, 24: 3 } as Record<number, number>)[graphic.frame] ?? 1);
      expect(graphic.bitmaps.map((bitmap: any) => bitmap.matrixOffset)).toEqual(
        graphic.bitmaps.map((bitmap: any) => bitmap.matrixOffset).sort((a: number, b: number) => a - b)
      );
    });
    expect(
      evidence.graphics.find((graphic: any) => graphic.frame === 20).bitmaps.map((bitmap: any) => bitmap.mediaId)
    ).toEqual([419, 419, 419, 419]);
  });
  it.skipIf(!hasRecoveryEvidence)(
    'preserves the independently inspected pulse-phaser placement matrices in source order',
    () => {
      expect(
        evidence.graphics.find((graphic: any) => graphic.frame === 20).bitmaps.map((bitmap: any) => bitmap.rawMatrix)
      ).toEqual([
        [36549, 0, 0, 36549, -157, -145],
        [36549, 0, 0, 36549, -156, 15],
        [36549, 0, 0, 36549, 93, -145],
        [36549, 0, 0, 36549, 94, 15],
      ]);
    }
  );
  it.skipIf(!hasRecoveryEvidence)('stages every matrix without changing historical collision registration', () => {
    evidence.profiles.forEach((profile: any) => {
      const visual = spatial.visuals.weaponProjectiles.find(item => item.weaponDefinitionId === profile.weaponId)!;
      const layers = 'layers' in visual ? visual.layers : [visual];
      expect(layers).toHaveLength(profile.graphic.bitmaps.length);
      const geometry = gameplay.combatGeometry.projectiles.find(item => item.weaponDefinitionId === profile.weaponId)!;
      const m = profile.graphic.rawMatrix;
      expect(geometry.size).toEqual({
        width: (profile.graphic.width * m[0]) / 65536,
        height: (profile.graphic.height * m[3]) / 65536,
      });
      expect(geometry.pivot).toEqual({ x: -m[4] / 20 / geometry.size.width, y: -m[5] / 20 / geometry.size.height });
      if ('layers' in visual)
        visual.layers.forEach((layer, index) =>
          expect(layer.bitmapTransform).toEqual(
            profile.graphic.bitmaps[index].rawMatrix.map((value: number, i: number) => value / (i < 4 ? 65536 : 20))
          )
        );
    });
  });
});
