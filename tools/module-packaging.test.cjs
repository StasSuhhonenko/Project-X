/** Failure behavior at the public-command / explicit-staging boundary. */
const test = require('node:test'),
  assert = require('node:assert/strict');
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path');
const { spawnSync } = require('node:child_process');
const { runModule } = require('../module.cjs');
const { checkModuleArtifacts } = require('./check-module-artifacts.cjs');

function fixture(t, stager) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'project-x-packaging-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const moduleRoot = path.join(root, 'modules/example');
  fs.mkdirSync(path.join(moduleRoot, 'public/game'), { recursive: true });
  fs.writeFileSync(path.join(moduleRoot, 'app.tsx'), 'export const mountGame = async () => () => {};');
  fs.writeFileSync(path.join(moduleRoot, 'public/game/module.json'), '{}');
  if (stager) {
    fs.mkdirSync(path.join(moduleRoot, 'recovery'));
    fs.writeFileSync(path.join(moduleRoot, 'recovery/stage.cjs'), stager);
  }
  return { root, moduleRoot };
}
const stager = `const fs=require('node:fs'),path=require('node:path');
if(process.argv[2]!=='--output-root')throw Error('isolated output required');
const root=process.argv[3];fs.mkdirSync(path.join(root,'public/game'),{recursive:true});
fs.writeFileSync(path.join(root,'public/game/module.json'),'{}');`;

test('development commands reject retired hooks even when a recovery hook exists', t => {
  const { root, moduleRoot } = fixture(t, stager);
  const tools = path.join(root, 'tools');
  fs.mkdirSync(tools);
  for (const script of ['run-module.cjs', 'check-module-artifacts.cjs'])
    fs.copyFileSync(path.join(__dirname, script), path.join(tools, script));
  for (const hook of ['stage.cjs', 'verify.cjs']) {
    const retired = path.join(moduleRoot, hook);
    fs.writeFileSync(retired, 'throw Error("retired hook ran");');
    assert.throws(
      () => checkModuleArtifacts(root, 'example'),
      /development hooks now live in recovery\/; move them before running/
    );
    const result = spawnSync(process.execPath, [path.join(tools, 'run-module.cjs'), 'example', 'test'], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /development hooks now live in recovery\/; move them before running/);
    assert.ok(result.stderr.includes(hook));
    fs.unlinkSync(retired);
  }
});

test('normal build needs no tools, preserves selected environment and stops on failed type checking', t => {
  const { root } = fixture(t),
    calls = [];
  const status = runModule('example', 'build', [], {
    root,
    spawn: (_executable, args, options) => {
      calls.push({ args, options });
      return { status: 2 };
    },
  });
  assert.equal(status, 2);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.env.GAME_MODULE, 'example');
  assert.throws(() => runModule('../example', 'build', [], { root }), /valid module/);
  assert.throws(() => runModule('example', 'test', [], { root }), /development workspace/);
  fs.unlinkSync(path.join(root, 'modules/example/public/game/module.json'));
  assert.throws(() => runModule('example', 'check-artifacts', [], { root }), /development workspace/);
  assert.throws(() => runModule('example', 'dev', [], { root }), /public\/game\/module.json/);
});
test('Vite receives flags after an optional leading separator', t => {
  const { root } = fixture(t);
  const calls = [];
  const spawn = (_exe, args) => {
    calls.push(args.slice(1));
    return { status: 0 };
  };
  runModule('example', 'dev', ['--', '--port', '5174'], { root, spawn });
  runModule('example', 'preview', ['--', '--port', '4174'], { root, spawn });
  runModule('example', 'build', ['--', '--emptyOutDir'], { root, spawn });
  assert.deepEqual(calls, [['--port', '5174'], ['preview', '--port', '4174'], ['-b'], ['build', '--emptyOutDir']]);
});
test('normal build and preview never invoke staging or development auditors', t => {
  const { root } = fixture(t, `throw Error('must not run');`),
    calls = [];
  const spawn = (_exe, args) => {
    calls.push(args);
    return { status: 0 };
  };
  assert.equal(runModule('example', 'build', ['--emptyOutDir'], { root, spawn }), 0);
  assert.equal(runModule('example', 'preview', ['--port', '4173'], { root, spawn }), 0);
  assert.equal(calls.length, 3);
  assert.ok(calls.every(args => !args[0].includes('tools') && !args[0].includes('stage.cjs')));
  assert.deepEqual(calls.at(-1).slice(1), ['preview', '--port', '4173']);
});
test('isolated regeneration detects changed, missing and extra artifacts without repairing them', t => {
  const { root, moduleRoot } = fixture(t, stager),
    manifest = path.join(moduleRoot, 'public/game/module.json');
  assert.deepEqual(checkModuleArtifacts(root, 'example'), { staged: true, differences: [] });
  fs.writeFileSync(manifest, '{"stale":true}');
  fs.writeFileSync(path.join(moduleRoot, 'public/game/extra.txt'), 'extra');
  assert.deepEqual(checkModuleArtifacts(root, 'example').differences, [
    { file: 'public/game/extra.txt', reason: 'unexpected' },
    { file: 'public/game/module.json', reason: 'mismatched' },
  ]);
  assert.equal(fs.readFileSync(manifest, 'utf8'), '{"stale":true}');
  fs.unlinkSync(manifest);
  assert.ok(
    checkModuleArtifacts(root, 'example').differences.some(
      d => d.file.endsWith('module.json') && d.reason === 'missing'
    )
  );
});
test('failed regeneration cannot be mistaken for freshness', t => {
  const { root, moduleRoot } = fixture(t, `throw Error('source evidence missing');`);
  assert.throws(() => checkModuleArtifacts(root, 'example'), /source evidence missing/);
  assert.equal(fs.readFileSync(path.join(moduleRoot, 'public/game/module.json'), 'utf8'), '{}');
});
test('freshness also detects a stale or missing runtime asset index without repairing it', t => {
  const { root, moduleRoot } = fixture(
    t,
    stager + "\nfs.writeFileSync(path.join(root,'runtime-asset-paths.json'),'{}');"
  );
  const index = path.join(moduleRoot, 'runtime-asset-paths.json');
  fs.writeFileSync(index, '{"stale":true}');
  assert.deepEqual(checkModuleArtifacts(root, 'example').differences, [
    { file: 'runtime-asset-paths.json', reason: 'mismatched' },
  ]);
  assert.equal(fs.readFileSync(index, 'utf8'), '{"stale":true}');
  fs.unlinkSync(index);
  assert.deepEqual(checkModuleArtifacts(root, 'example').differences, [
    { file: 'runtime-asset-paths.json', reason: 'missing' },
  ]);
});
