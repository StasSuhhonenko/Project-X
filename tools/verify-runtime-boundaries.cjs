/**
 * Audit maintained runtime imports in the engine and every game module.
 * The focused scanner covers static exports, side-effect imports and literal
 * dynamic imports. The emitted build graph complements this source audit.
 */
const fs = require('node:fs');
const path = require('node:path');

const normalize = value => value.replaceAll('\\', '/');
const within = (file, directory) => file === directory || file.startsWith(`${directory}/`);
const featureFile = file => file.startsWith('src/features/');
const featurePresentation = file => featureFile(file) && /(?:\.tsx|-view\.ts|-intent\.ts)$/.test(file);
const headless = file =>
  /^src\/(?:simulation|content|persistence|random)\//.test(file) || (featureFile(file) && !featurePresentation(file));
const graphics = specifier => /^(?:pixi\.js|three)(?:\/|$)|^@pixi\//.test(specifier);
const listRuntime = directory => {
  if (!fs.existsSync(directory)) return [];
  return fs
    .readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter(
      entry =>
        entry.isFile() &&
        /\.tsx?$/.test(entry.name) &&
        !/\.(?:d|test|spec)\.tsx?$/.test(entry.name) &&
        !/(?:^|\/)(?:analysis|tools|tests|docs|recovery|tmp)(?:\/|$)/.test(
          normalize(path.relative(directory, path.join(entry.parentPath, entry.name)))
        )
    )
    .map(entry => path.join(entry.parentPath, entry.name));
};
// Preserve quoted strings while removing comments; asset URLs can contain //.
const withoutComments = source =>
  source.replace(/(["'`])(?:\\.|(?!\1)[^\\])*?\1|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, token =>
    token.startsWith('//') || token.startsWith('/*') ? '' : token
  );
const imports = source =>
  Array.from(source.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)(['"])([^'"]+)\1/g), match => match[2]);

/** Return diagnostics without mutating the project; fixtures use this same audit. */
function auditRuntime(projectRoot) {
  const root = normalize(path.resolve(projectRoot));
  const sourceRoot = `${root}/src`;
  const modulesRoot = `${root}/modules`;
  // Match tsconfig/Vite's engine alias before applying any ownership rule or
  // following transitive renderer edges. Resolve dot segments as for relatives.
  const resolveSpecifier = (file, specifier) => {
    if (specifier.startsWith('@engine/')) return normalize(path.resolve(sourceRoot, specifier.slice(8)));
    if (specifier === '@engine') return sourceRoot;
    if (specifier.startsWith('.')) return normalize(path.resolve(path.dirname(file), specifier));
    return specifier;
  };
  const files = [...listRuntime(sourceRoot), ...listRuntime(modulesRoot)];
  const available = new Set(files.map(normalize));
  const relative = file => normalize(file).slice(root.length + 1);
  const resolveImport = (file, specifier) => {
    const base = resolveSpecifier(file, specifier);
    if (base === specifier) return specifier;
    // TypeScript can resolve emitted JavaScript names back to TypeScript source.
    const stem = base.replace(/\.jsx?$/, '');
    return (
      [base, `${stem}.ts`, `${stem}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find(candidate =>
        available.has(candidate)
      ) ?? base
    );
  };
  const violations = files.flatMap(file => {
    const absolute = normalize(file);
    const relativeFile = relative(file);
    const engine = within(absolute, sourceRoot);
    const owner = relativeFile.split('/')[1];
    const source = withoutComments(fs.readFileSync(file, 'utf8'));
    const worldParserImports = Array.from(
      source.matchAll(/\bimport\s+(?:[\w$]+\s*,\s*)?\{([^}]+)\}\s+from\s+(['"])([^'"]+)\2/g)
    ).flatMap(([, names, , specifier]) =>
      names.split(',').some(name => /^\s*parseWorldState(?:\s+as\s+[\w$]+)?\s*$/.test(name)) ? [specifier] : []
    );
    return [...new Set(imports(source))].flatMap(specifier => {
      const reasons = [];
      const resolved = resolveSpecifier(file, specifier);
      const projectRelative = resolved.startsWith(`${root}/`) ? resolved.slice(root.length + 1) : resolved;
      if (
        /^(analysis|tools|tests|docs|tmp|flashtrek_sourcecode original)\//.test(projectRelative) ||
        /^modules\/[^/]+\/(?:tools|tests|docs|recovery)\//.test(projectRelative)
      ) {
        reasons.push('runtime source cannot import recovery or analysis modules');
      }
      if (engine && within(resolved, modulesRoot)) {
        reasons.push('engine source cannot import a concrete game module');
      }
      if (!engine && within(resolved, modulesRoot) && !within(resolved, `${modulesRoot}/${owner}`)) {
        reasons.push('game module cannot import another game module');
      }
      if (!engine && /^src\/app\/app-store(?:-context)?(?:\.tsx?)?$/.test(projectRelative)) {
        reasons.push('game module cannot access the raw application store; use injected capabilities');
      }
      if (/(?:-view|-controller|-intent|-read-model)\.ts$/.test(relativeFile) && /^zod(?:\/|$)/.test(specifier)) {
        reasons.push('views, controllers, intents and read models cannot import Zod');
      }
      if (
        worldParserImports.includes(specifier) &&
        /^src\/simulation\/model\/world-(?:schema|state)(?:\.[jt]s)?$/.test(projectRelative) &&
        !within(relativeFile, 'src/persistence') &&
        relativeFile !== 'src/simulation/model/world-construction.ts'
      ) {
        reasons.push('parseWorldState is reserved for persistence and world construction');
      }
      if (
        [
          'selected-game-app',
          'selected-game-rules',
          'selected-game-client',
          'selected-game-presentation',
          'selected-gameplay-presentation',
        ].includes(specifier) &&
        relativeFile !== 'src/main.tsx'
      ) {
        reasons.push('only the host (src/main.tsx) can import the selected module');
      }
      if (headless(relativeFile)) {
        if (graphics(specifier) || /^(?:react|react-dom|zustand)(?:\/|$)/.test(specifier)) {
          reasons.push('headless code cannot import browser, UI, state, or rendering packages');
        }
        if (/^src\/(?:app|platform|rendering|ui)(?:\/|$)/.test(projectRelative)) {
          reasons.push('headless code cannot depend on application presentation');
        }
        if (featureFile(projectRelative) && featurePresentation(relative(resolveImport(file, specifier)))) {
          reasons.push('headless code cannot depend on feature presentation');
        }
      }
      return reasons.map(reason => ({ relativeFile, specifier, reason }));
    });
  });
  const concrete = file => /^src\/rendering\/(pixi|three)\//.test(relative(file));
  const graph = new Map(
    files.map(file => [
      normalize(file),
      imports(withoutComments(fs.readFileSync(file, 'utf8'))).map(specifier => ({
        specifier,
        target: resolveImport(file, specifier),
      })),
    ])
  );
  const findGraphics = (file, seen = new Set()) => {
    if (seen.has(file)) return null;
    seen.add(file);
    for (const edge of graph.get(file) ?? []) {
      if (graphics(edge.target) || concrete(edge.target)) return [edge.specifier];
      if (available.has(edge.target)) {
        const nested = findGraphics(edge.target, seen);
        if (nested) return [edge.specifier, ...nested];
      }
    }
    return null;
  };
  files.forEach(file => {
    const relativeFile = relative(file);
    const neutral =
      featureFile(relativeFile) ||
      /^src\/(?:app|ui|content|persistence|simulation|random)\//.test(relativeFile) ||
      /^src\/rendering\/(?:contracts|shared)\//.test(relativeFile) ||
      relativeFile === 'src/main.tsx';
    if (neutral) {
      const route = findGraphics(normalize(file));
      if (route && !violations.some(item => item.relativeFile === relativeFile && item.specifier === route[0]))
        violations.push({
          relativeFile,
          specifier: route[0],
          reason: `neutral owner reaches a concrete renderer: ${route.join(' -> ')}`,
        });
    }
    if (!headless(relativeFile)) return;
    // Ignore comments and literal data: a documentation sentence is not a DOM dependency.
    const code = fs
      .readFileSync(file, 'utf8')
      .replace(/(["'`])(?:\\.|(?!\1)[^\\])*?\1|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, '');
    if (
      /\b(window|document|navigator|localStorage|sessionStorage|requestAnimationFrame|AudioContext|webkitAudioContext|AudioBufferSourceNode|Audio|HTMLElement|HTMLCanvasElement|WebGLRenderingContext)\b/.test(
        code
      )
    )
      violations.push({
        relativeFile,
        specifier: '(global)',
        reason: 'headless core cannot use browser globals or DOM types',
      });
  });
  return { files: files.length, violations };
}
module.exports = { auditRuntime };
if (require.main === module) {
  const result = auditRuntime(path.resolve(__dirname, '..'));
  result.violations.forEach(item => console.error(`- ${item.relativeFile}: ${item.specifier} (${item.reason})`));
  if (result.violations.length) process.exitCode = 1;
  if (!result.violations.length)
    console.log(`Verified runtime dependency boundaries across ${result.files} TypeScript modules.`);
}
