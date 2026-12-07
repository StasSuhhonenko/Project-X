/**
 * Verify the selected distribution contains exactly its module's public files.
 * Compare file bytes, not merely filenames, and reject markers declared by other
 * modules. Bundle-graph code isolation is enforced separately by Vite.
 * This is an engineering regression check, not a legal originality test.
 */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
/** Read-only audit; accepts an explicit root for isolated failure fixtures. */
function verifyModuleBuild(root, moduleId) {
  assert.match(moduleId, /^[a-z][a-z0-9-]*$/);
  const publicRoot = path.join(root, 'modules', moduleId, 'public');
  const outputRoot = path.join(root, 'dist', moduleId);
  // Each module can declare distinctive content markers. The shared checker knows
  // no game-specific text, and ignores the selected module's own marker list.
  const foreignMarkers = fs
    .readdirSync(path.join(root, 'modules'), { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name !== moduleId)
    .flatMap(entry => {
      const markerFile = path.join(root, 'modules', entry.name, 'recovery/build-markers.json');
      if (!fs.existsSync(markerFile)) return [];
      const markers = JSON.parse(fs.readFileSync(markerFile, 'utf8'));
      assert.ok(
        Array.isArray(markers) && markers.every(marker => typeof marker === 'string' && marker.length > 0),
        'Invalid module build markers.'
      );
      return markers.map(marker => marker.toLowerCase());
    });
  const list = directory =>
    fs
      .readdirSync(directory, { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile())
      .map(entry => path.relative(directory, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
      .sort();
  const publicFiles = list(publicRoot);
  const manifest = JSON.parse(fs.readFileSync(path.join(publicRoot, 'game', 'module.json'), 'utf8'));
  const spatialFile = path.join(publicRoot, 'game/spatial.json');
  const spatial = fs.existsSync(spatialFile) ? JSON.parse(fs.readFileSync(spatialFile, 'utf8')) : null;
  const assetPaths = value => {
    if (typeof value === 'string') return value.startsWith('assets/') ? [value] : [];
    if (Array.isArray(value)) return value.flatMap(assetPaths);
    if (value && typeof value === 'object') return Object.values(value).flatMap(assetPaths);
    return [];
  };
  const selectedAssets = [...new Set(assetPaths([manifest, spatial]))];
  selectedAssets.forEach(asset => {
    assert.match(asset, /^assets\/[a-zA-Z0-9_/-]+\.[a-zA-Z0-9]+$/, 'Unsafe selected asset path.');
    assert.ok(publicFiles.includes(`game/${asset}`), `Selected asset is absent: ${asset}`);
  });
  const outputFiles = list(outputRoot);
  const policyFile = path.join(root, 'modules', moduleId, 'renderer-policy.json');
  if (fs.existsSync(policyFile)) {
    const policy = JSON.parse(fs.readFileSync(policyFile, 'utf8'));
    const graph = JSON.parse(fs.readFileSync(path.join(outputRoot, 'build-graph.json'), 'utf8'));
    assert.equal(graph.moduleId, moduleId, 'Build graph belongs to another module.');
    assert.equal(graph.schemaVersion, 1, 'Unsupported build graph.');
    assert.deepEqual(
      graph.chunks.map(chunk => chunk.file).sort(),
      outputFiles.filter(file => file.endsWith('.js')).sort(),
      'Build graph must cover every emitted JavaScript chunk.'
    );
    const modules = graph.chunks.flatMap(chunk => chunk.modules);
    // Vite records resolved project paths, so aliases and relative imports must
    // satisfy the same selected-module and runtime-only ownership constraints.
    assert.ok(
      modules.every(id => !id.startsWith('modules/') || id.startsWith(`modules/${moduleId}/`)),
      'Unselected module in build graph.'
    );
    assert.ok(
      modules.every(
        id =>
          !/^(?:analysis|tools|tests|docs|tmp)\//.test(id) &&
          !/^modules\/[^/]+\/(?:tools|tests|docs|recovery)\//.test(id)
      ),
      'Development-only file in build graph.'
    );
    assert.ok(
      policy.requiredPackages.every(name => modules.some(id => id.includes(`node_modules/${name}/`))),
      'Required renderer missing from build graph.'
    );
    assert.ok(
      policy.forbiddenPackages.every(name => modules.every(id => !id.includes(`node_modules/${name}/`))),
      'Forbidden renderer in build graph.'
    );
  }
  // Renaming a foreign bitmap/font/audio file must not bypass the textual marker
  // audit. Byte-identical assets already owned by the selected module are allowed.
  const digest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const selectedDigests = new Set(publicFiles.map(file => digest(path.join(publicRoot, file))));
  const foreignDigests = new Map();
  fs.readdirSync(path.join(root, 'modules'), { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name !== moduleId)
    .forEach(entry => {
      const foreignPublic = path.join(root, 'modules', entry.name, 'public');
      if (!fs.existsSync(foreignPublic)) return;
      list(foreignPublic).forEach(file => {
        const hash = digest(path.join(foreignPublic, file));
        if (!selectedDigests.has(hash)) foreignDigests.set(hash, `${entry.name}/${file}`);
      });
    });
  const moduleFiles = outputFiles.filter(file => file.startsWith('game/'));
  assert.deepEqual(moduleFiles, publicFiles, 'Distribution game files differ from the selected module.');
  publicFiles.forEach(file =>
    assert.deepEqual(fs.readFileSync(path.join(outputRoot, file)), fs.readFileSync(path.join(publicRoot, file)))
  );
  outputFiles.forEach(file => {
    assert.ok(
      file === 'index.html' || file === 'build-graph.json' || file.startsWith('assets/') || file.startsWith('game/'),
      `Unexpected distribution file: ${file}`
    );
    const foreignAsset = foreignDigests.get(digest(path.join(outputRoot, file)));
    assert.ok(!foreignAsset, `Another module's file appears as ${file}: ${foreignAsset}`);
    if (!/\.(json|js|html|svg|css)$/.test(file)) return;
    const text = fs.readFileSync(path.join(outputRoot, file), 'utf8').toLowerCase();
    assert.ok(
      !foreignMarkers.some(marker => text.includes(marker)),
      `Another module's content marker appears in ${file}`
    );
  });
  return publicFiles.length;
}
module.exports = { verifyModuleBuild };
if (require.main === module) {
  const moduleId = process.argv[2] ?? 'demo';
  const count = verifyModuleBuild(path.resolve(__dirname, '..'), moduleId);
  console.log(`Verified ${moduleId} distribution: ${count} module files, no unexpected public files.`);
}
