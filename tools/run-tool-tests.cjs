/** Run CommonJS tooling checks with their actual node:test owner. Vitest owns
 * TypeScript runtime suites; importing a node:test file there executes side
 * effects but registers no Vitest suite, producing misleading mixed results.
 * Directory arguments are game-neutral; absent module tools need no empty layer. */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const directory = process.argv[2] ?? 'tools';
if (directory !== 'tools' && !/^modules\/[a-z][a-z0-9-]*\/tools$/.test(directory)) {
  throw Error('Supply tools or a selected module tools directory.');
}
const root = path.resolve(__dirname, '..');
const collect = folder => {
  if (!fs.existsSync(folder)) return [];
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    const filename = path.join(folder, entry.name);
    if (entry.isDirectory()) return collect(filename);
    if (entry.isFile() && entry.name.endsWith('.test.cjs')) return [filename];
    return [];
  });
};
const files = collect(path.join(root, directory)).sort();
if (files.length) {
  const result = spawnSync(process.execPath, ['--test', ...files], { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
if (!files.length) process.stdout.write(`No Node tooling checks in ${directory}.\n`);
