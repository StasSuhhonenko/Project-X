/** Lint maintained source, tests and tools, including the local-only tools that
 * the publication .gitignore omits. Explicit files bypass directory-level Git
 * ignores; exclusion policy remains authoritative in .oxlintrc.json. Batches stay below Windows'
 * command-line limit. Only oxlint's safe --fix mode is exposed by npm scripts. */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const prettier = require('prettier');

const root = path.resolve(__dirname, '..');
const config = JSON.parse(fs.readFileSync(path.join(root, '.oxlintrc.json'), 'utf8'));
const ignored = file => config.ignorePatterns.some(pattern => path.matchesGlob(file, pattern));
const collect = relative => {
  const file = path.join(root, relative);
  if (!fs.existsSync(file) || ignored(relative)) return [];
  const stat = fs.lstatSync(file);
  if (stat.isDirectory()) return fs.readdirSync(file).flatMap(name => collect(`${relative}/${name}`));
  if (!stat.isFile() || !/\.[cm]?[jt]sx?$/.test(relative)) return [];
  return [relative];
};
const files = ['src', 'modules', 'tests', 'tools', 'module.cjs', 'vite.config.ts', 'vitest.config.ts']
  .flatMap(collect)
  .sort();
// Scan standalone uppercase checkpoint codes. Lowercase SVG path commands,
// CSS colors, and codes embedded in identifiers are valid source text.
const checkpointCode = /(?<![#\p{ID_Continue}$])C[1-9]\d?[a-g]?(?![\p{ID_Continue}$])/gu;
const runtimeFiles = files.filter(
  file =>
    /^(?:src|modules\/[^/]+)\//.test(file) &&
    !/\/(?:tests|recovery|tools|docs|public)\//.test(file) &&
    !/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file)
);

function checkpointDiagnostics() {
  return runtimeFiles.flatMap(filename =>
    fs
      .readFileSync(path.join(root, filename), 'utf8')
      .split(/\r?\n/)
      .flatMap((line, index) =>
        Array.from(line.matchAll(checkpointCode), match => ({
          filename,
          severity: 'error',
          code: 'project-x(checkpoint-code)',
          message: `Replace ${match[0]} with the feature name or explain the rule in plain language.`,
          labels: [{ span: { line: index + 1, column: match.index + 1 } }],
        }))
      )
  );
}

const options = process.argv.slice(2);
if (options.some(option => option !== '--fix')) throw Error('Supported lint option: --fix.');
async function lint() {
  // Protected formatter inputs must also remain read-only during lint fixes.
  // Warning debt stays visible in normal lint runs, without fixing it implicitly.
  const fix = options.includes('--fix');
  const protectedFiles = new Set(
    fix
      ? (
          await Promise.all(
            files.map(async file => {
              const info = await prettier.getFileInfo(path.join(root, file), {
                ignorePath: path.join(root, '.prettierignore'),
                resolveConfig: false,
              });
              return info.ignored ? file : null;
            })
          )
        ).filter(Boolean)
      : []
  );
  const warningRules = Object.entries(config.rules)
    .filter(([, rule]) => (Array.isArray(rule) ? rule[0] : rule) === 'warn')
    .flatMap(([name]) => ['-A', name]);
  const diagnostics = checkpointDiagnostics();
  let failed = false;
  // Sequential batching bounds argv length and keeps safe fixes deterministic.
  for (let offset = 0; offset < files.length; offset += 100) {
    const batch = files.slice(offset, offset + 100);
    const groups = fix
      ? [batch.filter(file => !protectedFiles.has(file)), batch.filter(file => protectedFiles.has(file))]
      : [batch];
    for (const group of groups) {
      if (!group.length) continue;
      const mutable = fix && !protectedFiles.has(group[0]);
      const result = spawnSync(
        process.execPath,
        [
          path.join(root, 'node_modules/oxlint/bin/oxlint'),
          '--format',
          'json',
          ...(mutable ? ['--fix', ...warningRules] : []),
          ...group,
        ],
        { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }
      );
      if (result.error) throw result.error;
      let report;
      try {
        report = JSON.parse(result.stdout);
      } catch {
        throw Error(result.stderr || result.stdout || 'Oxlint returned no diagnostic report.');
      }
      diagnostics.push(...report.diagnostics);
      if (result.status !== 0) failed = true;
    }
  }
  diagnostics.forEach(item => {
    const position = item.labels?.find(label => label.span)?.span;
    console.log(
      `${item.filename}:${position?.line ?? 1}:${position?.column ?? 1}: ${item.severity} ${item.code}: ${item.message}`
    );
  });
  const errors = diagnostics.filter(item => item.severity === 'error').length;
  const warnings = diagnostics.filter(item => item.severity === 'warning').length;
  console.log(`Linted ${files.length} files: ${errors} errors, ${warnings} warnings.`);
  if (failed || errors) process.exitCode = 1;
}
lint().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
