/**
 * BM1 shield-impact flash: fresh FLA recovery reproduces the reviewed
 * evidence, and the published view policy is exactly that evidence.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PixiSpatialConfigurationSchema } from '@engine/rendering/pixi/configuration';
import { requireLocal } from '../../../tests/fixtures/local-evidence';
import spatialData from '../public/game/spatial.json';
import { hasRecoveryEvidence } from './recovery-evidence';

const { recover } = requireLocal('modules/bm1/tools/recover-bm1-shield-flash.cjs') ?? {};
const spatial = PixiSpatialConfigurationSchema.parse(spatialData);
const evidence = hasRecoveryEvidence ? recover() : undefined;

describe('BM1 shield flash recovery', () => {
  it.skipIf(!hasRecoveryEvidence)('reproduces the reviewed evidence from the original FLA', () => {
    expect(evidence).toEqual(JSON.parse(readFileSync('analysis/bm1/SHIELD_FLASH_RECOVERY.json', 'utf8')));
  });

  it.skipIf(!hasRecoveryEvidence)('decodes the shared Symbol 151 instance colour and the source fade', () => {
    expect(evidence.instances.map((instance: { libraryReference: number }) => instance.libraryReference)).toEqual([
      151, 151,
    ]);
    expect(evidence.colorTransform).toEqual({
      red: { multiplier: -141 / 256, offset: 0 },
      green: { multiplier: 74 / 256, offset: 139 },
      blue: { multiplier: 1, offset: 157 },
    });
    expect(evidence.fade.alphaByFrame).toEqual([0.4, 0.3, 0.2, 0.1]);
  });
});

describe('BM1 published shield flash policy', () => {
  const flash = spatial.visuals.shieldFlash!;

  it.skipIf(!hasRecoveryEvidence)('publishes the recovered colour, curve and both source triggers', () => {
    expect(flash.colorTransform).toEqual(evidence.colorTransform);
    expect(flash.alphaByTick).toEqual(evidence.fade.alphaByFrame);
    expect(flash.player).toEqual({ requirePriorShields: true });
    expect(flash.npc).toEqual({ remainingDurabilityAbovePercent: 50 });
  });

  it.skipIf(!hasRecoveryEvidence)(
    'covers every staged ship whose source frame has art, and none with an empty frame',
    () => {
      const stagedShips = spatial.visuals.entities.map(visual => visual.entityDefinitionId).filter(id => id <= 67);
      const flashing = flash.entities.map(entry => entry.entityDefinitionId);
      const empty = evidence.frames
        .filter((frame: { relation: string }) => frame.relation === 'empty')
        .map((frame: { frame: number }) => frame.frame);
      expect(flashing.every(id => !empty.includes(id))).toBe(true);
      expect(stagedShips.filter(id => !empty.includes(id)).every(id => flashing.includes(id))).toBe(true);
    }
  );

  it.skipIf(!hasRecoveryEvidence)(
    'gives the Sentient Lifeform the source keldon replacement with the original bytes',
    () => {
      const entry = flash.entities.find(item => item.entityDefinitionId === 50)!;
      const frame = evidence.frames.find((item: { frame: number }) => item.frame === 50);
      expect(entry.artwork).toMatchObject({ nativeSize: frame.nativeSize, scale: frame.scale });
      expect(entry.artwork!.pivot).toMatchObject(frame.pivot);
      const published = readFileSync(`modules/bm1/public/game/${entry.artwork!.image}`);
      expect(createHash('sha256').update(published).digest('hex')).toBe(frame.sha256);
      expect(flash.entities.filter(item => item.artwork)).toHaveLength(1);
    }
  );
});
