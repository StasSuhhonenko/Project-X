import { readFileSync, writeFileSync } from 'node:fs';
import { expect, vi } from 'vitest';
import { WorldStateSchema, type WorldState } from '../../src/simulation/model/world-schema';

export function canonicalJson(value: unknown): string {
  return (
    JSON.stringify(
      value,
      (_key, child: unknown) => {
        if (typeof child !== 'object' || child === null || Array.isArray(child)) return child;
        const record = child as Record<string, unknown>;
        return Object.fromEntries(
          Object.keys(record)
            .sort()
            .map(key => [key, record[key]])
        );
      },
      2
    ) + '\n'
  );
}

export function expectGoldenWorld(path: URL, world: WorldState): void {
  const actual = canonicalJson(world);
  if (process.env.UPDATE_GOLDEN_REPLAYS === '1') {
    writeFileSync(path, actual);
    return;
  }
  const expected: unknown = JSON.parse(readFileSync(path, 'utf8'));
  expect(actual).toBe(canonicalJson(expected));
}

export function countWorldParses(run: () => void): number {
  const parse = vi.spyOn(WorldStateSchema, 'parse');
  try {
    run();
    return parse.mock.calls.length;
  } finally {
    parse.mockRestore();
  }
}
