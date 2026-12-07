/** Development-only freshness check. Regenerate into a fresh owned directory,
 * then compare exact filenames/bytes without repairing the maintained snapshot.
 * Modules with a stage hook support --output-root; originals stay read-only. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

function assertCurrentModuleHooks(moduleRoot) {
  const retired = ['stage.cjs', 'verify.cjs'].filter(file => fs.existsSync(path.join(moduleRoot, file)));
  if (retired.length)
    throw Error(
      `Module ${path.basename(moduleRoot)}: development hooks now live in recovery/; move them before running (${retired.join(', ')}).`
    );
}

function artifactFiles(root) {
  const files = fs.existsSync(path.join(root, 'public'))
    ? fs
        .readdirSync(path.join(root, 'public'), { recursive: true, withFileTypes: true })
        .filter(entry => entry.isFile())
        .map(entry => path.join(entry.parentPath, entry.name))
    : [];
  ['recovery/provenance.json', 'runtime-asset-paths.json'].forEach(file => {
    if (fs.existsSync(path.join(root, file))) files.push(path.join(root, file));
  });
  return new Map(
    files.map(file => [
      path.relative(root, file).replaceAll('\\', '/'),
      crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),
    ])
  );
}

/** Returns every difference so a missing file cannot hide an extra/stale one. */
function compareArtifacts(maintained, generated) {
  const actual = artifactFiles(maintained),
    expected = artifactFiles(generated);
  return [...new Set([...actual.keys(), ...expected.keys()])].sort().flatMap(file => {
    if (!actual.has(file)) return [{ file, reason: 'missing' }];
    if (!expected.has(file)) return [{ file, reason: 'unexpected' }];
    if (actual.get(file) !== expected.get(file)) return [{ file, reason: 'mismatched' }];
    return [];
  });
}

function checkModuleArtifacts(root, moduleId) {
  if (typeof moduleId !== 'string' || !/^[a-z][a-z0-9-]*$/.test(moduleId))
    throw Error('Supply a valid module folder ID.');
  const maintained = path.join(root, 'modules', moduleId),
    hook = path.join(maintained, 'recovery/stage.cjs');
  if (!fs.existsSync(maintained)) throw Error(`Missing module ${moduleId}.`);
  assertCurrentModuleHooks(maintained);
  if (!fs.existsSync(hook)) return { staged: false, differences: [] };
  const temporaryRoot = fs.realpathSync(os.tmpdir());
  const generated = fs.mkdtempSync(path.join(temporaryRoot, 'project-x-artifacts-'));
  try {
    const result = spawnSync(process.execPath, [hook, '--output-root', generated], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 4 * 1024 * 1024,
    });
    if (result.error) throw result.error;
    if (result.status !== 0)
      throw Error(
        `Artifact regeneration failed; maintained files were not rewritten.\n${result.stderr || result.stdout}`
      );
    if (!fs.existsSync(path.join(generated, 'public/game/module.json')))
      throw Error('Staging hook did not produce public/game/module.json in its isolated output.');
    return { staged: true, differences: compareArtifacts(maintained, generated) };
  } finally {
    // Delete only this exact fresh directory; never follow a replaced junction.
    if (path.dirname(path.resolve(generated)) !== temporaryRoot || fs.lstatSync(generated).isSymbolicLink())
      throw Error('Artifact cleanup escaped its owned temporary directory.');
    fs.rmSync(generated, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}
module.exports = { assertCurrentModuleHooks, compareArtifacts, checkModuleArtifacts };
if (require.main === module) {
  const moduleId = process.argv[2];
  try {
    const result = checkModuleArtifacts(path.resolve(__dirname, '..'), moduleId);
    if (result.differences.length) {
      result.differences.forEach(difference => console.error(`${difference.reason}: ${difference.file}`));
      throw Error(
        'Stale or mismatched artifacts: review inputs, prepare/stage explicitly, review the diff, then rerun check-artifacts.'
      );
    }
    console.log(
      result.staged
        ? `Verified ${moduleId} staged files/provenance match isolated regeneration; maintained files unchanged.`
        : `${moduleId} has directly authored content and no staging hook.`
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
