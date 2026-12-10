/**
 * Run a reviewed local module with game-neutral commands. Child processes use
 * argument arrays and the repository working directory so module-relative assets
 * and tests resolve consistently. All modules use the same hook locations.
 * Module hooks are trusted local code, matching the rules extension contract.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { assertCurrentModuleHooks } = require('./check-module-artifacts.cjs');
const [moduleId, command, ...extra] = process.argv.slice(2);
const root = path.resolve(__dirname, '..');
if (!moduleId || !/^[a-z][a-z0-9-]*$/.test(moduleId)) throw new Error('Supply a valid module folder ID.');
const moduleRoot = path.join(root, 'modules', moduleId);
assertCurrentModuleHooks(moduleRoot);
if (!fs.existsSync(path.join(moduleRoot, 'app.tsx'))) throw new Error(`Missing module app.tsx: ${moduleId}`);
const environment = { ...process.env, GAME_MODULE: moduleId };

/** Fail immediately; never run subsequent commands after a failed child. */
function run(script, args = []) {
  const result = spawnSync(process.execPath, [path.join(root, script), ...args], {
    cwd: root,
    env: environment,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

switch (command) {
  case 'dev':
  case 'build':
  case 'preview':
    // Compatibility for direct callers; the public root owns these commands.
    run('module.cjs', [moduleId, command, ...extra]);
    break;
  case 'test':
    if (fs.existsSync(path.join(moduleRoot, 'recovery/stage.cjs'))) run('tools/check-module-artifacts.cjs', [moduleId]);
    // Maintained presentation tests live beside their module-owned components;
    // narrowing to /tests would silently omit those contracts from normal gates.
    run('node_modules/vitest/vitest.mjs', ['run', `modules/${moduleId}`, ...extra]);
    run('tools/run-tool-tests.cjs', [`modules/${moduleId}/tools`]);
    if (fs.existsSync(path.join(moduleRoot, 'recovery/verify.cjs'))) run(`modules/${moduleId}/recovery/verify.cjs`);
    break;
  case 'check-artifacts':
    run('tools/check-module-artifacts.cjs', [moduleId]);
    break;
  case 'stage':
  case 'verify': {
    const hook = `modules/${moduleId}/recovery/${command}.cjs`;
    if (!fs.existsSync(path.join(root, hook))) throw new Error(`Module ${moduleId} has no ${command} hook.`);
    run(hook, extra);
    break;
  }
  default:
    throw new Error('Expected dev, build, preview, test, stage, verify, or check-artifacts.');
}
