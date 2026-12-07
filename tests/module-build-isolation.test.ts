/** Distribution isolation checks include renamed binary files, not only labels. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const { verifyModuleBuild } = createRequire(import.meta.url)('../tools/verify-module-build.cjs') as {
  verifyModuleBuild(root: string, moduleId: string): number;
};
const roots: string[] = [];
function fixture(extra: Record<string, string | Buffer> = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'project-x-build-'));
  roots.push(root);
  const manifest = JSON.stringify({ visuals: { entities: [{ image: 'assets/own.png' }] } });
  const files = {
    'modules/example/public/game/module.json': manifest,
    'modules/example/public/game/assets/own.png': Buffer.from([1, 2, 3]),
    'modules/other/public/game/assets/original.png': Buffer.from([4, 5, 6]),
    'modules/other/recovery/build-markers.json': '["foreign title"]',
    'dist/example/index.html': '<html>Independent title</html>',
    'dist/example/game/module.json': manifest,
    'dist/example/game/assets/own.png': Buffer.from([1, 2, 3]),
    ...extra,
  };
  Object.entries(files).forEach(([file, content]) => {
    const target = path.join(root, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  });
  return root;
}
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));
describe('distribution module ownership', () => {
  it('accepts selected public files with exact byte identity', () => {
    expect(verifyModuleBuild(fixture(), 'example')).toBe(2);
  });
  it('rejects renamed foreign artwork inside emitted assets', () => {
    expect(() =>
      verifyModuleBuild(fixture({ 'dist/example/assets/renamed.png': Buffer.from([4, 5, 6]) }), 'example')
    ).toThrow(/Another module's file/);
  });
  it('rejects unselected presentation text inside emitted code', () => {
    expect(() =>
      verifyModuleBuild(fixture({ 'dist/example/assets/main.js': 'console.log("foreign title")' }), 'example')
    ).toThrow(/content marker/);
  });
  it('rejects corrupted selected artwork and extra staged public files', () => {
    expect(() =>
      verifyModuleBuild(fixture({ 'dist/example/game/assets/own.png': Buffer.from([9]) }), 'example')
    ).toThrow();
    expect(() =>
      verifyModuleBuild(fixture({ 'dist/example/game/assets/extra.png': Buffer.from([9]) }), 'example')
    ).toThrow(/Distribution game files differ/);
  });
});
