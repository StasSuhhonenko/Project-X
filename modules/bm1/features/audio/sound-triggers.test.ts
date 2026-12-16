import { expect, it } from 'vitest';
import spatial from '../../public/game/spatial.json';
import { soundContent } from './sound-content';
import { isSoundOnStage, soundStagePosition, weaponSound } from './sound-triggers';

it.each([
  [{ x: -50, y: 0 }, false],
  [{ x: -49.999, y: 0 }, true],
  [{ x: 700, y: 0 }, false],
  [{ x: 699.999, y: 0 }, true],
  [{ x: 0, y: -50 }, false],
  [{ x: 0, y: -49.999 }, true],
  [{ x: 0, y: 550 }, false],
  [{ x: 0, y: 549.999 }, true],
  [{ x: NaN, y: 0 }, false],
] as const)('uses strict stage bounds %#', (position, expected) => {
  expect(isSoundOnStage(position)).toBe(expected);
});

it('projects committed geometry independently of CSS size and retains the source zoom pivot', () => {
  expect(soundStagePosition({ x: 100, y: 50 }, { x: 100, y: 50 }, 1, spatial.viewport)).toEqual({ x: 298.6, y: 195.5 });
  expect(soundStagePosition({ x: 100, y: 50 }, { x: 100, y: 50 }, 2, spatial.viewport)).toEqual({
    x: 298.3,
    y: 195.25,
  });
});

it('covers every mapped weapon, its gate exceptions and source binding quirks', () => {
  Object.entries(soundContent.weaponSounds).forEach(([weapon, { sound }]) => {
    expect(weaponSound(Number(weapon), { x: 0, y: 0 }, true)).toBe(sound);
  });
  [1, 2, 3, 4, 5, 6, 19].forEach(id => expect(weaponSound(id, { x: 700, y: 0 })).toBeNull());
  [22, 23, 24, 26].forEach(id => expect(weaponSound(id, { x: 700, y: 0 })).not.toBeNull());
  expect(weaponSound(25, { x: 700, y: 0 }, true)).toBe('tractorbeam');
  expect(weaponSound(25, { x: 0, y: 0 })).toBeNull();
  expect(weaponSound(10, { x: 0, y: 0 })).toBe('rompulse');
  [20, 21, 27, 999].forEach(id => expect(weaponSound(id, { x: 0, y: 0 })).toBeNull());
});
