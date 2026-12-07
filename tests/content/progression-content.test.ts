import { describe, expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createGameModule } from '../../src/content/game-module';

describe('progression content boundary', () => {
  it.each(['skills', 'tallies'] as const)('rejects duplicate %s IDs', key => {
    const input = structuredClone(demo);
    input.progression[key].push(input.progression[key][0]!);
    expect(() => createGameModule(input, rules)).toThrow('unique');
  });
  it('accepts optional content and the independently authored example', () => {
    expect(createGameModule(demo, rules).definition.progression!.skills).toHaveLength(2);
    const { progression: _progression, ...without } = demo;
    expect(createGameModule(without, rules).definition.progression).toBeUndefined();
  });
});
