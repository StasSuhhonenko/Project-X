/** Alias imports must obey the same ownership rules as relative imports. These
 * isolated source fixtures never modify maintained runtime TypeScript files. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { auditRuntime } = require('./verify-runtime-boundaries.cjs');

function audit(t, sources) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-alias-boundary-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  Object.entries(sources).forEach(([name, source]) => {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, source);
  });
  return auditRuntime(root).violations;
}

test('modules can consume neutral engine aliases and existing relatives', t => {
  assert.deepEqual(
    audit(t, {
      'src/ui/contract.ts': 'export const contract = 1;',
      'modules/example/rules.ts': "import { contract } from '@engine/ui/contract'; export { contract };",
      'modules/example/client.ts': "export { contract } from '../../src/ui/contract';",
    }),
    []
  );
});

[
  ['raw store', 'modules/example/rules.ts', '@engine/app/app-store', 'raw application store'],
  ['store context', 'modules/example/rules.ts', '@engine/app/app-store-context', 'raw application store'],
  ['presentation', 'src/simulation/feature.ts', '@engine/ui/contract', 'application presentation'],
  ['other module', 'modules/example/rules.ts', '@engine/../modules/other/rules', 'another game module'],
  ['concrete game', 'src/content/contract.ts', '@engine/../modules/example/rules', 'concrete game module'],
  ['recovery', 'modules/example/rules.ts', '@engine/../tools/recover', 'recovery or analysis'],
].forEach(([name, file, specifier, reason]) => {
  test(`alias cannot bypass ${name} boundary`, t => {
    const violations = audit(t, { [file]: `export * from '${specifier}';` });
    assert.ok(
      violations.some(item => item.reason.includes(reason)),
      JSON.stringify(violations)
    );
  });
});

test('neutral imports follow transitive renderer edges through aliases', t => {
  const violations = audit(t, {
    'src/ui/contract.ts': "export * from '@engine/rendering/shared/bridge';",
    'src/rendering/shared/bridge.ts': "export * from '@engine/rendering/pixi/view';",
    'src/rendering/pixi/view.ts': "export { Application } from 'pixi.js';",
  });
  assert.ok(
    violations.some(
      item =>
        item.relativeFile === 'src/ui/contract.ts' && item.reason.includes('neutral owner reaches a concrete renderer')
    )
  );
});

['AudioContext', 'webkitAudioContext', 'AudioBufferSourceNode', 'Audio'].forEach(name => {
  test(`headless code cannot acquire browser audio through ${name}`, t => {
    const violations = audit(t, { 'src/simulation/sound.ts': `const device = new ${name}();` });
    assert.ok(violations.some(item => item.reason.includes('browser globals')));
  });
});
