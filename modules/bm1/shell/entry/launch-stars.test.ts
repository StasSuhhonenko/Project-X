import { expect, it } from 'vitest';
import raw from '../viewport/sky-data.json';
import { LAUNCH_STAR_TILE, launchStars } from './launch-stars';

it('scatters the original star symbols in a stable tile', () => {
  const colours = new Set(raw.stars.map(star => `#${star.color.toString(16).padStart(6, '0')}`));
  expect(launchStars.length).toBeGreaterThan(0);
  expect(launchStars.every(star => colours.has(star.fill))).toBe(true);
  expect(new Set(launchStars.map(star => star.fill)).size).toBe(colours.size);
  expect(
    launchStars.every(star => star.x >= 0 && star.x < LAUNCH_STAR_TILE && star.y >= 0 && star.y < LAUNCH_STAR_TILE)
  ).toBe(true);
  expect(launchStars.every(star => /^M[-\d.,]+( L[-\d.,]+)+ Z$/.test(star.path))).toBe(true);
  expect(Object.isFrozen(launchStars)).toBe(true);
});
