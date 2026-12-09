/** Architectural failure fixtures exercise imports from both sides of the seam. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { auditRuntime } = require('../tools/verify-runtime-boundaries.cjs') as {
  auditRuntime(root: string): { files: number; violations: { relativeFile: string; reason: string }[] };
};
const roots: string[] = [];
function fixture(files: Record<string, string>) {
  const root = mkdtempSync(path.join(tmpdir(), 'project-x-boundary-'));
  roots.push(root);
  Object.entries(files).forEach(([file, source]) => {
    const target = path.join(root, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, source);
  });
  return auditRuntime(root);
}
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));
describe('selected presentation runtime boundary', () => {
  it('allows an explicit module client to select its own adapter', () => {
    expect(
      fixture({
        'src/main.tsx': "import('selected-game-client');",
        'src/rendering/contracts/view.ts': 'export interface View {}',
        'modules/example/client.tsx': "import '../../src/rendering/three/view';",
        'src/rendering/three/view.ts': "import { Scene } from 'three';",
      }).violations
    ).toEqual([]);
  });
  it('rejects selected clients outside composition and concrete types in neutral contracts', () => {
    const result = fixture({
      'src/app/host.ts': "import('selected-game-client');",
      'src/rendering/contracts/view.ts': "import type { Scene } from 'three';",
    });
    expect(result.violations).toHaveLength(2);
  });
  it('rejects transitive renderer imports through a library-free-looking barrel', () => {
    const result = fixture({
      'src/persistence/load.ts': "import '../bridge';",
      'src/bridge.ts': "export * from './rendering/pixi/view';",
      'src/rendering/pixi/view.ts': "import 'pixi.js';",
    });
    expect(
      result.violations.some(
        item => item.relativeFile === 'src/persistence/load.ts' && item.reason.includes('concrete renderer')
      )
    ).toBe(true);
  });
  it('rejects browser globals in headless core without requiring an import', () => {
    const result = fixture({ 'src/content/loader.ts': 'export const value = document.title;' });
    expect(result.violations[0]?.reason).toContain('browser globals');
  });
  it('rejects all optional development roots, including module-local tooling', () => {
    const result = fixture({
      'src/ui/view.ts': "import '../../tests/helper'; import('../../docs/example'); import '../../tmp/fixture';",
      'modules/example/ui/menu.tsx':
        "import '../tools/decoder'; import('../tests/fixture'); export { x } from '../docs/example';",
    });
    expect(result.violations).toHaveLength(6);
  });
  it('allows composition selection and module-owned UI using shared contracts', () => {
    const result = fixture({
      'src/main.tsx':
        "import { EntryPresentation } from 'selected-game-presentation'; import('selected-gameplay-presentation');",
      'src/ui/entry.ts': 'export interface Props {}',
      'modules/example/entry.tsx': "import type { Props } from '../../src/ui/entry';",
      'modules/example/stage.cjs': "require('../../analysis/decoder.cjs');",
      'modules/example/tests/pilot.ts': "import '../tools/fixture';",
    });
    expect(result.files).toBe(3);
    expect(result.violations).toEqual([]);
  });
  it('rejects engine selection away from composition and direct concrete imports', () => {
    const result = fixture({
      'src/ui/menu.tsx':
        "import 'selected-game-presentation'; import('selected-gameplay-presentation'); export { Entry } from '../../modules/example/entry';",
    });
    expect(result.violations).toHaveLength(3);
  });
  it('rejects recovery imports and another module from maintained module UI', () => {
    const result = fixture({
      'modules/example/ui/menu.tsx':
        "import '../../../analysis/gallery'; import('../../../tools/decoder'); export { X } from '../../other/rules';",
    });
    expect(result.violations).toHaveLength(3);
  });
  it('preserves simulation isolation and ignores import-like comments', () => {
    const result = fixture({
      'src/simulation/world.ts': "// import 'react';\nimport type { Props } from '../ui/entry'; import('pixi.js');",
    });
    expect(result.violations).toHaveLength(2);
  });
  it('prevents module presentation from bypassing injected commands with raw store access', () => {
    const result = fixture({
      'modules/example/entry.tsx':
        "import { useAppStore } from '../../src/app/app-store-context'; import type { AppStore } from '../../src/app/app-store';",
    });
    expect(result.violations).toHaveLength(2);
  });
});

describe('feature file roles', () => {
  it('reserves named world parser imports for persistence and world construction', () => {
    const result = fixture({
      'src/persistence/save.ts': "import { parseWorldState } from '../simulation/model/world-schema';",
      'src/simulation/model/world-construction.ts': "import { parseWorldState } from './world-schema';",
      'modules/example/rules.ts': "import { parseWorldState as parse } from '@engine/simulation/model/world-state';",
    });
    expect(result.violations).toEqual([
      expect.objectContaining({
        relativeFile: 'modules/example/rules.ts',
        reason: expect.stringContaining('parseWorldState'),
      }),
    ]);
  });

  it('rejects Zod imports in runtime views, controllers, intents and read models', () => {
    const result = fixture({
      'src/ui/repair-view.ts': "import { z } from 'zod';",
      'modules/example/ui/map-controller.ts': "import type { ZodType } from 'zod/v4';",
      'modules/example/ui/map-read-model.ts': "import { z } from 'zod';",
      'src/app/start-intent.ts': "import('zod');",
      'src/persistence/save.ts': "import { z } from 'zod';",
      'modules/example/ui/map-content.ts': "import { z } from 'zod';",
    });
    expect(result.violations.map(item => item.relativeFile).sort()).toEqual([
      'modules/example/ui/map-controller.ts',
      'modules/example/ui/map-read-model.ts',
      'src/app/start-intent.ts',
      'src/ui/repair-view.ts',
    ]);
  });

  it.each([
    ['react', 'rendering packages'],
    ['react-dom/client', 'rendering packages'],
    ['zustand/vanilla', 'rendering packages'],
    ['pixi.js', 'rendering packages'],
    ['three', 'rendering packages'],
    ['@pixi/core', 'rendering packages'],
    ['./trade-view', 'feature presentation'],
    ['@engine/features/trade/trade-intent.js', 'feature presentation'],
    ['./trade-panel.tsx', 'feature presentation'],
    ['../../ui/entry', 'application presentation'],
  ])('rejects a headless feature import of %s', (specifier, reason) => {
    const result = fixture({
      'src/features/trade/trade.ts': `import '${specifier}';`,
      'src/features/trade/trade-view.ts': 'export const view = 1;',
      'src/features/trade/trade-intent.ts': 'export const intent = 1;',
      'src/features/trade/trade-panel.tsx': 'export const panel = 1;',
      'src/ui/entry.ts': 'export const entry = 1;',
    });
    expect(result.violations).toEqual([
      expect.objectContaining({ relativeFile: 'src/features/trade/trade.ts', reason: expect.stringContaining(reason) }),
    ]);
  });

  it('applies the same import restrictions to other headless owners', () => {
    const result = fixture({
      'src/content/catalog.ts': "import 'react';",
      'src/persistence/save.ts': "import '../platform/browser/save';",
      'src/random/stream.ts': "import '../features/trade/trade-view';",
      'src/features/trade/trade-view.ts': 'export const view = 1;',
    });
    expect(result.violations.map(item => item.relativeFile).sort()).toEqual([
      'src/content/catalog.ts',
      'src/persistence/save.ts',
      'src/random/stream.ts',
    ]);
  });

  it('rejects browser globals in headless features', () => {
    const result = fixture({ 'src/features/trade/trade.ts': 'export const value = window.innerWidth;' });
    expect(result.violations[0]?.reason).toContain('browser globals');
  });

  it('allows feature views to select headless data and feature components to import React', () => {
    const result = fixture({
      'src/features/trade/trade.ts': 'export const price = 1;',
      'src/features/trade/trade-view.ts': "import { price } from './trade'; export const view = { price };",
      'src/features/trade/trade-panel.tsx': "import 'react'; import './trade-view';",
    });
    expect(result.violations).toEqual([]);
  });

  it('rejects a transitive concrete renderer dependency from feature presentation', () => {
    const result = fixture({
      'src/features/trade/trade-panel.tsx': "import '../../bridge';",
      'src/bridge.ts': "export * from './rendering/three/view';",
      'src/rendering/three/view.ts': "import 'three';",
    });
    expect(result.violations).toEqual([
      expect.objectContaining({
        relativeFile: 'src/features/trade/trade-panel.tsx',
        reason: expect.stringContaining('neutral owner reaches a concrete renderer'),
      }),
    ]);
  });
});
