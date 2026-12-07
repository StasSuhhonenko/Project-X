import { describe, expect, it } from 'vitest';
import bm1 from '../../modules/bm1/public/game/module.json';
import bm1Spatial from '../../modules/bm1/public/game/spatial.json';
import demo from '../../modules/demo/public/game/module.json';
import demoSpatial from '../../modules/demo/renderer-fixtures/pixi-spatial.json';
import { GameModuleSchema } from '../../src/content/schemas/game-module';
import { createPixiSceneDefinition } from '../../src/rendering/pixi/configuration';
import { entityVisualSize } from '../../src/rendering/pixi/entity-visual-size';

const gameplay = GameModuleSchema.parse(demo);
const PixiValidation = {
  parse: (input: unknown) =>
    createPixiSceneDefinition(
      (input as { moduleId: string }).moduleId === 'bm1' ? GameModuleSchema.parse(bm1) : gameplay,
      input
    ),
  safeParse: (input: unknown) => {
    try {
      return {
        success: true,
        data: createPixiSceneDefinition(
          (input as { moduleId: string }).moduleId === 'bm1' ? GameModuleSchema.parse(bm1) : gameplay,
          input
        ),
      };
    } catch {
      return { success: false };
    }
  },
};
describe('Pixi configuration validation', () => {
  it('composes independent per-axis artwork scales and rejects invalid or overflowing dimensions', () => {
    const authored = (axisScale: unknown) => ({
      ...demoSpatial,
      visuals: {
        ...demoSpatial.visuals,
        entities: demoSpatial.visuals.entities.map(visual =>
          visual.entityDefinitionId === 1 ? { ...visual, scale: 0.5, axisScale, playerScale: 0.25 } : visual
        ),
      },
    });
    const visual = PixiValidation.parse(authored({ x: 2, y: 0.75 })).visuals.entities[0]!;
    expect(entityVisualSize(visual)).toEqual({ width: 40, height: 18 });
    expect(entityVisualSize(visual, 'player')).toEqual({ width: 10, height: 4.5 });
    expect(visual.nativeSize).toEqual({ width: 40, height: 48 });
    [
      { x: 0, y: 1 },
      { x: 1, y: -1 },
      { x: Infinity, y: 1 },
      { x: 1, y: Number.MAX_VALUE },
      { x: 1, y: 1, z: 1 },
      { x: 1 },
      1,
    ].forEach(axisScale => expect(PixiValidation.safeParse(authored(axisScale)).success).toBe(false));
    expect(PixiValidation.safeParse({ ...demo, schemaVersion: 13 }).success).toBe(false);
  });
  it('validates player-only scale independently and rejects invalid composed dimensions', () => {
    const authored = (playerScale: unknown, scale = 0.5) => ({
      ...demoSpatial,
      visuals: {
        ...demoSpatial.visuals,
        entities: demoSpatial.visuals.entities.map(visual =>
          visual.entityDefinitionId === 1 ? { ...visual, scale, playerScale } : visual
        ),
      },
    });
    const definition = PixiValidation.parse(authored(0.25));
    expect(definition.visuals.entities[0]).toMatchObject({ scale: 0.5, playerScale: 0.25 });
    [0, -1, Infinity, NaN, Number.MAX_VALUE, '0.25'].forEach(value => {
      expect(PixiValidation.safeParse(authored(value)).success).toBe(false);
    });
    expect(PixiValidation.safeParse(authored(Number.MIN_VALUE, Number.MIN_VALUE)).success).toBe(false);
    const structureScale = {
      ...demoSpatial,
      visuals: {
        ...demoSpatial.visuals,
        entities: demoSpatial.visuals.entities.map(visual => ({ ...visual, playerScale: 0.5 })),
      },
    };
    expect(PixiValidation.safeParse(structureScale).success).toBe(false);
  });

  it('validates optional authored entity scale and rejects prior module formats', () => {
    const withScale = (scale: unknown) => ({
      ...demoSpatial,
      visuals: { ...demoSpatial.visuals, entities: demoSpatial.visuals.entities.map(visual => ({ ...visual, scale })) },
    });
    const definition = PixiValidation.parse(withScale(0.625));
    expect(definition.visuals.entities[0]).toMatchObject({
      nativeSize: { width: 40, height: 48 },
      scale: 0.625,
    });
    [0, -1, Infinity, NaN, Number.MAX_VALUE, '0.625'].forEach(value => {
      expect(PixiValidation.safeParse(withScale(value)).success).toBe(false);
    });
  });

  it('validates module-owned beam visuals and their weapon references', () => {
    expect(PixiValidation.parse(bm1Spatial).visuals.weaponBeams.map(visual => visual.weaponDefinitionId)).toEqual([
      1, 2, 3, 4, 5,
    ]);
    const dangling = structuredClone(bm1Spatial);
    dangling.visuals.weaponBeams[0]!.weaponDefinitionId = 999;
    expect(PixiValidation.safeParse(dangling).success).toBe(false);
    const duplicate = structuredClone(bm1Spatial);
    duplicate.visuals.weaponBeams.push(duplicate.visuals.weaponBeams[0]!);
    expect(PixiValidation.safeParse(duplicate).success).toBe(false);
  });

  it('rejects incomplete, unordered and out-of-cycle beam keyposes at the content boundary', () => {
    const candidate = structuredClone(bm1Spatial);
    const beam = candidate.visuals.weaponBeams.find(visual => visual.weaponDefinitionId === 3)!;
    beam.frameCycleTicks = 1;
    expect(PixiValidation.safeParse(candidate).success).toBe(false);
    beam.frameCycleTicks = 3;
    beam.frames![0]!.firstAgeTick = 1;
    expect(PixiValidation.safeParse(candidate).success).toBe(false);
    beam.frames![0]!.firstAgeTick = 0;
    beam.frames![1]!.firstAgeTick = 0;
    expect(PixiValidation.safeParse(candidate).success).toBe(false);
    beam.frames![1]!.firstAgeTick = 1;
    expect(PixiValidation.safeParse(candidate).success).toBe(true);
    delete (beam as { frameCycleTicks?: number }).frameCycleTicks;
    expect(PixiValidation.safeParse(candidate).success).toBe(false);
  });

  it.each([
    [
      'missing player visual',
      (value: typeof demoSpatial) => {
        value.visuals.entities.splice(0, 1);
      },
    ],
    [
      'missing station visual',
      (value: typeof demoSpatial) => {
        value.visuals.entities.splice(1, 1);
      },
    ],
    [
      'missing planet visual',
      (value: typeof demoSpatial) => {
        value.visuals.planets = [];
      },
    ],
    [
      'escaping asset',
      (value: typeof demoSpatial) => {
        value.visuals.entities[0]!.image = '../other/sprite.png';
      },
    ],
    [
      'external asset',
      (value: typeof demoSpatial) => {
        value.visuals.entities[0]!.image = 'https://example.com/sprite.png';
      },
    ],
    [
      'duplicate entity visual',
      (value: typeof demoSpatial) => {
        value.visuals.entities.push(value.visuals.entities[0]!);
      },
    ],
    [
      'invalid native size',
      (value: typeof demoSpatial) => {
        value.visuals.entities[0]!.nativeSize.width = 0;
      },
    ],
    [
      'invalid pivot status',
      (value: typeof demoSpatial) => {
        value.visuals.entities[0]!.pivot.status = 'unknown';
      },
    ],
  ])('rejects %s at the spatial boundary', (_name, mutate) => {
    const candidate = structuredClone(demoSpatial);
    mutate(candidate);
    expect(PixiValidation.safeParse(candidate).success).toBe(false);
  });
  it('rejects missing destination art before creating a client', () => {
    const candidate = structuredClone(demoSpatial);
    candidate.visuals.planets = candidate.visuals.planets.filter(item => item.visualTypeId !== 2);
    expect(PixiValidation.safeParse(candidate).success).toBe(false);
  });
});
