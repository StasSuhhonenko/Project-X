/**
 * Shared selection marker: an independently authored policy on the demo
 * module exercises publication validation, the renderer-neutral size and
 * pulse rules, and the Pixi adapter (authored strokes and the placeholder
 * ring). GPU appearance is a browser checkpoint, not asserted here.
 */
import { describe, expect, it, vi } from 'vitest';
import { rules } from '../../modules/demo/rules';
import { entityVisualSize } from '../../src/rendering/pixi/entity-visual-size';
import { createSelectionMarker } from '../../src/rendering/pixi/selection-marker';
import {
  displayedExtent,
  selectionMarkerAlpha,
  SelectionMarkerAppearanceSchema,
  selectionMarkerScale,
} from '../../src/rendering/shared/selection-marker';
import { createRenderingFixture, demoRenderingSource } from '../fixtures/rendering-module';

vi.mock('pixi.js', () => {
  class Point {
    x = 0;
    y = 0;
    set(x: number, y?: number) {
      this.x = x;
      this.y = y ?? x;
    }
  }
  class Graphics {
    calls: string[] = [];
    position = new Point();
    scale = new Point();
    alpha = 1;
    visible = true;
    moveTo(x: number, y: number) {
      this.calls.push(`M${x},${y}`);
      return this;
    }
    lineTo(x: number, y: number) {
      this.calls.push(`L${x},${y}`);
      return this;
    }
    quadraticCurveTo(cx: number, cy: number, x: number, y: number) {
      this.calls.push(`Q${cx},${cy},${x},${y}`);
      return this;
    }
    circle(x: number, y: number, radius: number) {
      this.calls.push(`C${x},${y},${radius}`);
      return this;
    }
    stroke(style: { color: number; width: number }) {
      this.calls.push(`S${style.color.toString(16)},${style.width}`);
      return this;
    }
  }
  class Container {
    children: Graphics[] = [];
    addChild(child: Graphics) {
      this.children.push(child);
    }
  }
  return { Graphics, Container };
});

/** Independent of BM1: two open strokes, one curved, and a three-frame pulse. */
const authored = {
  strokes: [
    { path: { start: [-10, -8], segments: [{ control: [0, -12], to: [10, -8] }] }, widthPixels: 2, color: 0x00ff00 },
    { path: { start: [-10, 8], segments: [{ to: [10, 8] }] }, widthPixels: 1, color: 0x0000ff },
  ],
  bounds: { left: -10, top: -10, right: 10, bottom: 10 },
  sizing: 'mean-displayed-extent-at-selection',
  alphaByFrame: [1, 0.5, 0.25],
} as const;
const appearance = SelectionMarkerAppearanceSchema.parse(authored);

function definition(selectionMarker?: unknown) {
  const visuals = { ...demoRenderingSource.visuals, ...(selectionMarker ? { selectionMarker } : {}) };
  return createRenderingFixture({ ...demoRenderingSource, visuals }, rules).definition;
}

describe('selection marker rules', () => {
  it('measures the displayed axis-aligned extent with rotation and zoom', () => {
    expect(displayedExtent({ width: 40, height: 20 }, 0, 1)).toEqual({ width: 40, height: 20 });
    const quarter = displayedExtent({ width: 40, height: 20 }, 90, 2);
    expect(quarter.width).toBeCloseTo(10);
    expect(quarter.height).toBeCloseTo(20);
    const diagonal = displayedExtent({ width: 40, height: 20 }, 45, 1);
    expect(diagonal.width).toBeCloseTo(60 * Math.SQRT1_2);
    expect(diagonal.height).toBeCloseTo(60 * Math.SQRT1_2);
  });

  it('fits the bounds to the mean extent on both axes', () => {
    expect(selectionMarkerScale(appearance, { width: 40, height: 20 })).toEqual({ x: 1.5, y: 1.5 });
    const tall = SelectionMarkerAppearanceSchema.parse({
      ...authored,
      bounds: { left: 0, top: 0, right: 10, bottom: 30 },
    });
    expect(selectionMarkerScale(tall, { width: 30, height: 30 })).toEqual({ x: 3, y: 1 });
  });

  it('steps the opacity cycle by whole presentation frames and repeats it', () => {
    const at = (ms: number) => selectionMarkerAlpha(appearance, ms, 10);
    expect([0, 99, 100, 250, 300, 399, 400].map(at)).toEqual([1, 1, 0.5, 0.25, 1, 1, 0.5]);
    expect(at(-50)).toBe(1);
  });

  it('rejects malformed policies at the publication boundary', () => {
    const invalid = [
      { ...authored, strokes: [] },
      { ...authored, bounds: { left: 1, top: 0, right: 1, bottom: 2 } },
      { ...authored, alphaByFrame: [] },
      { ...authored, alphaByFrame: [1.5] },
      { ...authored, sizing: 'fixed' },
      { ...authored, strokes: [{ ...authored.strokes[0], color: 0x1000000 }] },
      { ...authored, extra: true },
    ];
    invalid.forEach(input => expect(SelectionMarkerAppearanceSchema.safeParse(input).success).toBe(false));
    expect(() => definition({ ...authored, alphaByFrame: [] })).toThrow();
    expect(definition(authored).visuals.selectionMarker).toEqual(appearance);
  });
});

describe('Pixi selection marker', () => {
  const visual = () => definition().visuals.entities[0]!;

  it('draws authored strokes once, sizes at selection and keeps that size until reselected', async () => {
    const { Container } = await import('pixi.js');
    const layer = new Container();
    const game = definition(authored);
    const marker = createSelectionMarker(game, layer);
    const graphics = (layer as unknown as { children: Array<Record<string, unknown>> }).children[0]!;
    expect(graphics.calls).toEqual(['M-10,-8', 'Q0,-12,10,-8', 'Sff00,2', 'M-10,8', 'L10,8', 'Sff,1']);
    expect(graphics.visible).toBe(false);
    const target = { entityId: 'a', visual: visual(), rotationDegrees: 0, screen: { x: 5, y: 6 } };
    const size = entityVisualSize(target.visual);
    // Bounds are 20 px on each axis.
    const expected = (size.width + size.height) / 2 / 20;
    marker.render(target, 1, 1000);
    expect(graphics).toMatchObject({ visible: true, alpha: 1, position: { x: 5, y: 6 } });
    expect((graphics.scale as { x: number }).x).toBeCloseTo(expected);
    // A later zoom or turn moves the marker but does not refit it.
    marker.render({ ...target, rotationDegrees: 90, screen: { x: 7, y: 8 } }, 4, 1001 + 1000 / game.framesPerSecond);
    expect(graphics).toMatchObject({ alpha: 0.5, position: { x: 7, y: 8 } });
    expect((graphics.scale as { x: number }).x).toBeCloseTo(expected);
    // Deselection hides it; selecting again restarts size and pulse.
    marker.render(null, 4, 2000);
    expect(graphics.visible).toBe(false);
    marker.render(target, 2, 3000);
    expect(graphics).toMatchObject({ visible: true, alpha: 1 });
    expect((graphics.scale as { x: number }).x).toBeCloseTo(expected / 2);
  });

  it('falls back to the neutral placeholder ring that follows zoom', async () => {
    const { Container } = await import('pixi.js');
    const layer = new Container();
    const marker = createSelectionMarker(definition(), layer);
    const graphics = (layer as unknown as { children: Array<Record<string, unknown>> }).children[0]!;
    expect(graphics.calls).toEqual(['C0,0,1', 'Sffd36a,0.08']);
    const target = { entityId: 'a', visual: visual(), rotationDegrees: 0, screen: { x: 1, y: 2 } };
    const scale = (zoom: number) => {
      marker.render(target, zoom, 0);
      return (graphics.scale as { x: number }).x;
    };
    expect(scale(1)).toBeCloseTo(scale(2) * 2);
    expect(graphics.alpha).toBe(1);
  });
});
