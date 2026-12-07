/** Behavioral tests for legacy-compatible fixed-frame player navigation. */
import { describe, expect, it } from 'vitest';
import type { ShipDefinition } from '@engine/content/schemas/game-content';
import { parsePlayerMovementState, type PlayerMovementState } from '@engine/simulation/model/player-state';
import { canWarp } from '../features/flight/flight-mode';
import { updatePlayerMovement } from '../features/flight/navigation';

const vessel: ShipDefinition = {
  id: 6,
  category: 'ship',
  name: 'Saber Class',
  description: 'Test fixture based on recovered content ID 6.',
  sizeClass: 1,
  fuelEfficiency: 1,
  cargoCapacity: 10,
  maximumHull: 100,
  maximumShields: 100,
  maximumSpeedPerFrame: 100,
  turnDegreesPerFrame: 10,
  basePrice: 1000,
  startingWeaponIds: [1, null, null],
};

function createPlayer(overrides: Partial<PlayerMovementState> = {}): PlayerMovementState {
  return parsePlayerMovementState({
    position: { x: 0, y: 0 },
    rotationDegrees: 0,
    speedPerFrame: 0,
    flightMode: 'impulse',
    energy: 50,
    notice: null,
    repairing: false,
    ...overrides,
  });
}

const idleControls = { accelerate: false, decelerate: false, turnLeft: false, turnRight: false } as const;

describe('updatePlayerMovement', () => {
  it('accelerates using the recovered sub-warp increment', () => {
    const result = updatePlayerMovement(createPlayer(), vessel, { ...idleControls, accelerate: true });

    expect(result.speedPerFrame).toBe(-2);
    expect(result.position).toEqual({ x: 0, y: -2 });
  });

  it('adds the recovered warp increment after crossing speed -25', () => {
    const result = updatePlayerMovement(createPlayer({ speedPerFrame: -25 }), vessel, {
      ...idleControls,
      accelerate: true,
    });

    expect(result.speedPerFrame).toBe(-32);
  });

  it('uses half turn rate at warp and preserves Flash right-key precedence', () => {
    const result = updatePlayerMovement(createPlayer({ speedPerFrame: -30, rotationDegrees: 20 }), vessel, {
      ...idleControls,
      turnLeft: true,
      turnRight: true,
    });

    expect(result.rotationDegrees).toBe(25);
  });

  it('blocks speed and steering changes while repairing but keeps existing drift', () => {
    const result = updatePlayerMovement(
      createPlayer({ repairing: true, speedPerFrame: -10, rotationDegrees: 90 }),
      vessel,
      { accelerate: true, decelerate: true, turnLeft: true, turnRight: true }
    );

    expect(result.speedPerFrame).toBe(-10);
    expect(result.rotationDegrees).toBe(90);
    expect(result.position.x).toBeCloseTo(10);
    expect(result.position.y).toBeCloseTo(0);
  });

  it('uses zoom-adjusted warp threshold, acceleration, clamp, turning and world displacement', () => {
    const started = createPlayer({ speedPerFrame: -11, rotationDegrees: 90 });
    const result = updatePlayerMovement(started, vessel, { ...idleControls, accelerate: true, turnRight: true }, 2);
    // -11 - 2 crosses -25/2; the extra source increment is 5/2.
    expect(result.speedPerFrame).toBe(-15.5);
    expect(result.rotationDegrees).toBe(95);
    expect(result.position.x).toBeCloseTo(Math.sin((95 * Math.PI) / 180) * 15.5);
    const braking = updatePlayerMovement(
      createPlayer({ speedPerFrame: -15 }),
      vessel,
      { ...idleControls, decelerate: true },
      2
    );
    expect(braking.speedPerFrame).toBe(-12);
    const clamped = updatePlayerMovement(
      createPlayer({ speedPerFrame: -48 }),
      vessel,
      { ...idleControls, accelerate: true },
      2
    );
    expect(clamped.speedPerFrame).toBe(-50);
  });

  it('keeps the authored vessel limit independent of the zoom denominator', () => {
    const limited = { ...vessel, maximumSpeedPerFrame: 20 };
    const atLimit = updatePlayerMovement(
      createPlayer({ speedPerFrame: -20 }),
      limited,
      { ...idleControls, accelerate: true },
      4
    );
    expect(atLimit.speedPerFrame).toBe(-20);
    const zoomedSaber = updatePlayerMovement(
      createPlayer({ speedPerFrame: -18, energy: 49 }),
      limited,
      { ...idleControls, accelerate: true, turnRight: true },
      4
    );
    expect(zoomedSaber.speedPerFrame).toBe(-20);
    expect(zoomedSaber.flightMode).toBe('impulse');
    expect(zoomedSaber.rotationDegrees).toBe(10);
    expect(zoomedSaber.energy).toBe(49.5);
  });

  it('admits exactly the ships that cross native warp at zoom 1 (S7 guard boundary)', () => {
    // Maximum 24: -22 -> -24 then stops; never below -25, so impulse at any zoom.
    expect(canWarp(24)).toBe(false);
    const max24 = updatePlayerMovement(
      createPlayer({ speedPerFrame: -22 }),
      { ...vessel, maximumSpeedPerFrame: 24 },
      { ...idleControls, accelerate: true },
      4
    );
    expect(max24).toMatchObject({ speedPerFrame: -24, flightMode: 'impulse' });
    // Maximum 25: the check precedes the step, so -24 -> -26 crosses -25 and
    // takes the -5 warp boost to -31, as the source B'rel/Hideki do.
    expect(canWarp(25)).toBe(true);
    const max25 = updatePlayerMovement(
      createPlayer({ speedPerFrame: -24 }),
      { ...vessel, maximumSpeedPerFrame: 25 },
      { ...idleControls, accelerate: true }
    );
    expect(max25).toMatchObject({ speedPerFrame: -31, flightMode: 'warp' });
    // Source edge case kept: from an odd speed a maximum-25 ship can stall at -25,
    // which is not below the threshold and therefore still impulse.
    const stalled = updatePlayerMovement(
      createPlayer({ speedPerFrame: -23 }),
      { ...vessel, maximumSpeedPerFrame: 25 },
      { ...idleControls, accelerate: true }
    );
    expect(stalled).toMatchObject({ speedPerFrame: -25, flightMode: 'impulse' });
    expect([0, 5, 20, 23].map(canWarp)).toEqual([false, false, false, false]);
    expect([24.5, 35, 50].map(canWarp)).toEqual([true, true, true]);
  });

  it('settles warp cost before controls, then recharges from default reserves', () => {
    const atThreshold = updatePlayerMovement(createPlayer({ speedPerFrame: -25, energy: 10 }), vessel, {
      ...idleControls,
      accelerate: true,
    });
    // Crossing into warp this frame does not pay until the next enterFrame.
    expect(atThreshold.energy).toBe(10.5);
    expect(atThreshold.speedPerFrame).toBe(-32);
    const inWarp = updatePlayerMovement(atThreshold, vessel, idleControls);
    expect(inWarp.energy).toBe(10.5);
    expect(inWarp.speedPerFrame).toBe(-32);
    const zoomed = updatePlayerMovement(createPlayer({ speedPerFrame: -13, energy: 10 }), vessel, idleControls, 2);
    expect(zoomed.energy).toBe(10);
  });

  it('uses equipped warp core and preserves the source recharge overshoot', () => {
    const withCore = { ...vessel, startingWeaponIds: [21, null, null] as ShipDefinition['startingWeaponIds'] };
    const result = updatePlayerMovement(createPlayer({ speedPerFrame: -30, energy: 50 }), withCore, idleControls);
    expect(result.energy).toBe(50.5);
    const next = updatePlayerMovement(result, withCore, idleControls);
    expect(next.energy).toBe(50);
    expect(updatePlayerMovement(next, withCore, idleControls).energy).toBe(50.5);
  });

  it('forces a power-failed vessel to minimum drift and rejects acceleration', () => {
    const noRecharge = { ...vessel, fuelEfficiency: 0 };
    const result = updatePlayerMovement(
      createPlayer({ speedPerFrame: -30, energy: 0.25 }),
      noRecharge,
      { ...idleControls, accelerate: true },
      2
    );
    expect(result.energy).toBe(0);
    expect(result.speedPerFrame).toBe(-0.5);
    expect(result.position.y).toBe(-0.5);
    expect(result.notice).toEqual({
      sequence: 1,
      code: 'power-failure',
      message: 'Warning: Power Failure.',
    });
    expect(Object.isFrozen(result.notice)).toBe(true);
    const next = updatePlayerMovement(result, noRecharge, idleControls, 2);
    expect(next.notice).toBe(result.notice);
    const failedAgain = updatePlayerMovement(
      createPlayer({
        speedPerFrame: -30,
        energy: 0.25,
        notice: result.notice,
      }),
      noRecharge,
      idleControls,
      2
    );
    expect(failedAgain.notice?.sequence).toBe(2);
  });
});
