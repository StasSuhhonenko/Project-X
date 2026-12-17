import { describe, expect, it, vi } from 'vitest';
import type { PixiSceneDefinition } from '@engine/rendering/pixi/configuration';
import type { PixiSceneDecoration } from '@engine/rendering/pixi/spatial-presentation';
import spatial from '../public/game/spatial.json';
import { createOptionsController } from '../shell/options/options-controller';
import { createSpatialPresentation } from '../shell/spatial-presentation';

const binding = vi.hoisted(() => ({ decoration: null as PixiSceneDecoration | null }));
vi.mock('@engine/rendering/pixi/spatial-presentation', () => ({
  createPixiSpatialPresentation: (_definition: unknown, decoration: PixiSceneDecoration) => {
    binding.decoration = decoration;
    return { dispose() {} };
  },
}));

describe('display options at scene preparation', () => {
  it('omits backdrop and sun only and retains the original scene definition', () => {
    const options = createOptionsController();
    // The factory only forwards the definition; no content parsing is bypassed
    // in the runtime path, which already loads and validates the full module.
    const definition = spatial as unknown as PixiSceneDefinition;
    createSpatialPresentation(definition, undefined, options);
    const decoration = binding.decoration!;
    expect(decoration.clearColor).toBe('#000000');
    expect(decoration.backgroundImageForSystem(1)).toContain('background');
    const sun = decoration.parallaxLayersForSystem!(1, 123);
    expect(sun).toHaveLength(1);
    options.toggle('background');
    expect(decoration.backgroundImageForSystem(1)).toBeUndefined();
    expect(decoration.parallaxLayersForSystem!(1, 123)).toEqual([]);
    options.toggle('cursor');
    options.toggle('cursor');
    expect(options.getSnapshot().backgroundCaption).toBe('');
    expect(decoration.backgroundImageForSystem(1)).toContain('background');
    expect(decoration.parallaxLayersForSystem!(1, 123)).toEqual(sun);
  });
});
