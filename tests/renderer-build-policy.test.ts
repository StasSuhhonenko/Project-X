/** Real negative build: forbidden resolution must fail before tree shaking. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'vite';
import { expect, it } from 'vitest';
import { createRendererBoundaryPlugin } from '../vite.config';

it('refuses a forbidden renderer import in an actual isolated build', async () => {
  const temporary = path.resolve('tmp');
  mkdirSync(temporary, { recursive: true });
  const root = mkdtempSync(path.join(temporary, 'renderer-resolution-'));
  try {
    writeFileSync(path.join(root, 'index.html'), '<script type="module" src="/main.js"></script>');
    writeFileSync(path.join(root, 'main.js'), "import { Application } from 'pixi.js'; console.log(Application);");
    const failure = await build({
      configFile: false,
      root,
      logLevel: 'silent',
      plugins: [
        createRendererBoundaryPlugin({ requiredPackages: ['three'], forbiddenPackages: ['pixi.js'] }, 'example', root),
      ],
      build: { write: false },
    }).then(
      () => null,
      error => error as Error
    );
    if (!failure?.message.includes('Forbidden renderer package resolution'))
      throw new Error(`Unexpected build result: ${failure?.message ?? 'succeeded'}`);
    expect(failure.message).toContain('Forbidden renderer package resolution');
  } finally {
    if (!root.startsWith(temporary + path.sep)) throw new Error('Fixture cleanup escaped workspace.');
    rmSync(root, { recursive: true, force: true });
  }
});
