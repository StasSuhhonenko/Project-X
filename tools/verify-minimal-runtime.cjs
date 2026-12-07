/** Development-only clean-copy acceptance. Git's effective publish selection is
 * the source of truth: no second hand-maintained module runtime file list.
 * Copy src/modules plus explicit root configuration, install fresh dependencies,
 * and exercise normal commands with every optional development directory absent.
 * The retained copy supports subsequent dev/preview browser checks and diagnosis. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { verifyModuleBuild } = require('./verify-module-build.cjs');
const root = path.resolve(__dirname, '..');
const rootFiles = [
  '.gitignore',
  'README.md',
  'index.html',
  'package.json',
  'package-lock.json',
  'module.cjs',
  'tsconfig.json',
  'tsconfig.app.json',
  'tsconfig.node.json',
  'vite.config.ts',
];
// Engine aliases resolve entirely through the copied tsconfig/Vite configs;
// normal builds require no development resolver or lint/format configuration.
const digest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function verifyMinimalRuntime() {
  const git = process.env.GIT_EXECUTABLE || 'git';
  const selection = spawnSync(
    git,
    [
      '-c',
      `core.excludesFile=${process.platform === 'win32' ? 'NUL' : '/dev/null'}`,
      'ls-files',
      '--cached',
      '--others',
      '--exclude-standard',
      '-z',
      '--',
      'src',
      'modules',
    ],
    { cwd: root, encoding: 'utf8' }
  );
  if (selection.error) throw selection.error;
  if (selection.status !== 0) throw Error(selection.stderr);
  // Git's cached list includes unstaged deletions during a mechanical move.
  // Publication is the existing selected source, never those retired paths.
  const selected = [...new Set(selection.stdout.split('\0').filter(Boolean))].filter(file =>
    fs.existsSync(path.join(root, file))
  );
  // Published collaborator documents and tests do not belong in the runtime
  // copy: it proves that normal commands need neither of them.
  const runtime = selected.filter(
    file =>
      !/^modules\/[^/]+\/(?:CONVERSION_PLAN\.md|docs\/[^/]+\.md)$/.test(file) &&
      !/^modules\/[^/]+\/tests\/|\.(?:test|spec)\./.test(file)
  );
  const moduleIds = [
    ...new Set(runtime.filter(file => /^modules\/[^/]+\/rules\.ts$/.test(file)).map(file => file.split('/')[1])),
  ].sort();
  assert.ok(moduleIds.length, 'Publish selection contains no runnable modules.');
  assert.ok(
    runtime.every(file => !/(?:^|\/)(?:analysis|tools|tests|docs|recovery|tmp)(?:\/|$)|\.(?:test|spec)\./.test(file)),
    'Publish selection includes development-only files.'
  );
  const files = [...rootFiles, ...runtime].sort();
  fs.mkdirSync(path.join(root, 'tmp'), { recursive: true });
  const output = fs.mkdtempSync(path.join(root, 'tmp/minimal-runtime-'));
  const copy = path.join(output, 'source');
  const report = {
    startedAt: new Date().toISOString(),
    copy,
    moduleIds,
    files: files.length,
    checks: [],
    commands: [],
    status: 'running',
  };
  const environment = { ...process.env };
  delete environment.GAME_MODULE; // Exercise the default even when called from a selected-module command.
  const run = (label, args, expectedStatus = 0) => {
    console.log(label);
    const result = spawnSync(process.execPath, args, {
      cwd: copy,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      timeout: 180000,
      env: environment,
    });
    const log = path.join(output, `${label}.log`);
    fs.writeFileSync(log, (result.stdout ?? '') + (result.stderr ?? ''));
    report.commands.push({ label, args, status: result.status, log });
    if (result.error) throw result.error;
    assert.equal(result.status, expectedStatus, `${label} failed; see ${log}`);
  };
  try {
    files.forEach(file => {
      assert.ok(!file.split('/').includes('..'), 'Copy input escaped workspace.');
      const target = path.join(copy, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(root, file), target);
    });
    assert.deepEqual(
      fs
        .readdirSync(copy, { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .map(entry => entry.name)
        .sort(),
      ['modules', 'src']
    );
    const before = files.map(file => ({ file, sha256: digest(path.join(copy, file)) }));
    fs.writeFileSync(path.join(output, 'source-sha256.json'), JSON.stringify(before, null, 2) + '\n');
    const npmCli = [
      process.env.npm_execpath,
      path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'),
      path.resolve(path.dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js'),
    ].find(file => file && fs.existsSync(file));
    assert.ok(npmCli, 'Cannot locate npm CLI for a shell-free clean install.');
    run('install', [npmCli, 'ci', '--offline', '--no-audit', '--no-fund']);
    assert.equal(fs.lstatSync(path.join(copy, 'node_modules')).isSymbolicLink(), false);
    run('typecheck', [npmCli, 'run', 'typecheck']);
    run('default-build', [npmCli, 'run', 'build']);
    moduleIds.forEach(moduleId =>
      run(`selected-${moduleId}-build`, [npmCli, 'run', 'module', '--', moduleId, 'build'])
    );
    // Prove each selected module also builds when its peer is physically absent.
    // Moves are confined to this fresh acceptance copy; always restore on failure.
    moduleIds.forEach(moduleId => {
      const moved = [];
      try {
        moduleIds
          .filter(peer => peer !== moduleId)
          .forEach(peer => {
            const original = path.join(copy, 'modules', peer),
              held = path.join(output, `held-${peer}`);
            assert.ok(original.startsWith(copy + path.sep) && held.startsWith(output + path.sep));
            fs.renameSync(original, held);
            moved.push({ original, held });
          });
        run(`only-${moduleId}-build`, [npmCli, 'run', 'module', '--', moduleId, 'build']);
      } finally {
        moved.reverse().forEach(({ original, held }) => fs.renameSync(held, original));
      }
    });
    report.distributions = moduleIds.map(moduleId => ({ moduleId, files: verifyModuleBuild(copy, moduleId) }));
    run('development-command-unavailable', ['module.cjs', moduleIds[0], 'stage'], 1);
    assert.match(
      fs.readFileSync(path.join(output, 'development-command-unavailable.log'), 'utf8'),
      /development workspace/
    );
    assert.deepEqual(
      files.map(file => ({ file, sha256: digest(path.join(copy, file)) })),
      before,
      'Normal commands changed maintained content.'
    );
    ['analysis', 'tools', 'tests', 'docs', 'tmp', 'flashtrek_sourcecode original'].forEach(folder =>
      assert.equal(fs.existsSync(path.join(copy, folder)), false)
    );
    report.checks.push(
      'Fresh offline npm ci; no reused/junctioned node_modules',
      'Default and selected builds/type checks pass with only published runtime inputs',
      'Each selected module builds with its peer module physically absent',
      'Selected public files have exact byte identity and separate distributions',
      'Maintained inputs unchanged; optional development commands report their missing workspace'
    );
    report.status = 'passed';
  } catch (error) {
    report.status = 'failed';
    report.failure = String(error.stack ?? error);
    throw error;
  } finally {
    report.finishedAt = new Date().toISOString();
    fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(
      JSON.stringify({ status: report.status, copy, report: path.join(output, 'report.json'), failure: report.failure })
    );
  }
  return report;
}
module.exports = { verifyMinimalRuntime };
if (require.main === module) {
  try {
    verifyMinimalRuntime();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
