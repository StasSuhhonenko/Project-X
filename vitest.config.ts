/** Development-only test configuration. Normal Vite builds need no test runner. */
import { configDefaults, defineConfig, mergeConfig } from 'vitest/config';
import runtimeConfig from './vite.config.ts';

// Merge the runtime resolver so @engine/* has one Vite/Vitest definition.
export default defineConfig(environment =>
  mergeConfig(runtimeConfig(environment), {
    test: {
      environment: 'node',
      // node:test owns CommonJS tool checks; collecting them here loses suites.
      exclude: [...configDefaults.exclude, '**/*.test.cjs'],
    },
  })
);
