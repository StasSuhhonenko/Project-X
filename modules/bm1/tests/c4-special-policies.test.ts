/** Source-specific decisions; shared candidate-world sequencing and geometry
 * are covered by independent engine fixtures rather than duplicated here. */
import { describe, expect, it } from 'vitest';
import { evaluatePrimaryFire } from '../features/combat/primary-weapon';
import { getSpecialWeapon, selectSpecialEffectSlots } from '../features/combat/special-weapon-rules';

describe('C4 source-special policies', () => {
  it('keeps independently scoped status, reveal, tractor and hit intents frozen', () => {
    expect(getSpecialWeapon(23)).toMatchObject({
      kind: 'pulse',
      initialCursor: null,
      policy: { engineDisableFrames: 200, resetCursorAt: 'after-stations', scanCountPerTick: 1 },
    });
    expect(getSpecialWeapon(24)).toMatchObject({ policy: { reveal: true, engineDisableFrames: 0 } });
    expect(getSpecialWeapon(25)).toMatchObject({
      kind: 'tractor',
      firstResetAgeTicks: 2,
      resetIntervalTicks: 1,
      resetCount: 58,
      maximumAgeTicks: 62,
    });
    expect(getSpecialWeapon(26)).toMatchObject({
      kind: 'pulse',
      energyDebitMultiplier: 2,
      initialCursor: null,
      policy: {
        hitFlagAmount: 100,
        playerHitFlagAmount: 10,
        scanCountPerTick: 9,
        standingDeltaPerOverlap: -1,
        resetCursorAfterScalePercent: 20,
      },
    });
    expect(getSpecialWeapon(27)).toEqual({ kind: 'no-effect', energyDebitMultiplier: 1 });
    expect(getSpecialWeapon(21)).toBeNull();
    const pulse = getSpecialWeapon(23)!;
    expect(Object.isFrozen(pulse)).toBe(true);
    if (pulse.kind === 'pulse') expect(Object.isFrozen(pulse.policy)).toBe(true);
  });

  it('preserves source holes and the next unused query independently of actor order', () => {
    const slots = selectSpecialEffectSlots({
      actorSpawnSlots: [null, 'entity-4', null, 'entity-9'],
      stationSpawnSlots: [null, 'entity-4', null],
      actors: [],
    });
    expect(slots).toEqual([null, 'entity-4', null, 'entity-9', null]);
    expect(Object.isFrozen(slots)).toBe(true);
  });

  it('allows a free cloak disable and affordable double branch without weakening strict dispatch', () => {
    const fire = (id: number, energy: number, energyCost: number) =>
      evaluatePrimaryFire({
        player: { position: { x: 0, y: 0 }, repairing: false, flightMode: 'impulse', energy },
        vessel: { sizeClass: 4 },
        weapon: { id, energyCost, cooldownFrames: 5 },
        target: null,
        cameraZoom: 1,
      });
    expect(fire(22, 0, 0)).toEqual({ cooldownFramesBeforeEndOfTick: 10 });
    expect(fire(22, 199, 200)).toBeNull();
    expect(fire(26, 1000, 1000)).not.toBeNull();
    expect(fire(26, 999, 1000)).toBeNull();
    expect(fire(23, 200, 200)).toBeNull();
    expect(fire(23, 201, 200)).not.toBeNull();
    expect(fire(27, 51, 50)).not.toBeNull();
  });
});
