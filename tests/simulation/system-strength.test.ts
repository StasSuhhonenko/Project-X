import { expect, it } from 'vitest';
import { selectSystemStrength } from '../../src/simulation/model/lifecycle-state';

it('selects live strength, preserving zero/negative values and falling back only when absent', () => {
  const system = { id: 7, initialStrength: 42 };
  expect(selectSystemStrength({ lifecycle: { systemStrength: [] } }, system)).toBe(42);
  [0, -3, 81].forEach(value => {
    expect(selectSystemStrength({ lifecycle: { systemStrength: [{ systemId: 7, value }] } }, system)).toBe(value);
  });
});
