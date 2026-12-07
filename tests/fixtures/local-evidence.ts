/** Access to local-only test evidence.
 *
 * Some tests compare maintained content with material that is never published:
 * extracted original game files, recovery tools and staging workspaces. Those
 * tests run in the full local workspace and skip in a published clone, so a
 * fresh checkout can still run every other test. Paths are relative to the
 * repository root, which is the test runner's working directory. */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const rootRequire = createRequire(resolve('package.json'));

/** True when every listed file or directory is present in this workspace. */
export const hasLocalEvidence = (...paths: string[]) => paths.every(path => existsSync(resolve(path)));

/** Parse a local-only JSON file, or return undefined when it is absent. */
export const readLocalJson = (path: string) =>
  hasLocalEvidence(path) ? JSON.parse(readFileSync(resolve(path), 'utf8')) : undefined;

/** Load a local-only CommonJS tool, or return undefined when it is absent. */
export const requireLocal = (path: string) => (hasLocalEvidence(path) ? rootRequire(resolve(path)) : undefined);
