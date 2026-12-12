/** Development-only test configuration. Normal Vite builds need no test runner. */
import { existsSync, readFileSync } from 'node:fs';
import { configDefaults, defineConfig, mergeConfig, type TestProjectConfiguration } from 'vitest/config';
import { z } from 'zod';
import runtimeConfig from './vite.config.ts';

// Run expensive integration suites separately without changing test timeouts.
function testProjects(): TestProjectConfiguration[] | undefined {
  const moduleId = process.env.GAME_MODULE;
  if (!moduleId) return;
  const root = `modules/${moduleId}/`;
  const manifest = root + 'tests/serial-suites.json';
  if (!existsSync(manifest)) return;
  const files = z
    .array(z.string().regex(/^[\w/-]+\.test\.tsx?$/))
    .nonempty()
    .parse(JSON.parse(readFileSync(manifest, 'utf8')));
  const serial = files.map(file => root + file);
  return [
    { extends: true, test: { name: 'parallel', exclude: serial } },
    { extends: true, test: { name: 'serial', include: serial, maxWorkers: 1, sequence: { groupOrder: 1 } } },
  ];
}

// Merge the runtime resolver so @engine/* has one Vite/Vitest definition.
export default defineConfig(environment =>
  mergeConfig(runtimeConfig(environment), {
    test: {
      environment: 'node',
      projects: testProjects(),
      // node:test owns CommonJS tool checks; collecting them here loses suites.
      exclude: [...configDefaults.exclude, '**/*.test.cjs'],
    },
  })
);
