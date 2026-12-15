import { useRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { usePresentationClock } from '../use-presentation-clock';
import { createTacticalController } from './tactical-controller';
import { strengthCoverTransform, TacticalPresentation } from './tactical-presentation';
import type { TacticalReadModel } from './tactical-read-model';

vi.mock('react', async importOriginal => {
  const react = await importOriginal<typeof import('react')>();
  return {
    ...react,
    useRef: vi.fn(react.useRef),
    useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
  };
});
vi.mock('./tactical-controller', async importOriginal => {
  const original = await importOriginal<typeof import('./tactical-controller')>();
  return { ...original, createTacticalController: vi.fn(original.createTacticalController) };
});
vi.mock('../artwork/runtime-assets', () => ({ runtimeAssetUrl: (file: string) => '/game/' + file }));
vi.mock('../use-presentation-clock', () => ({ usePresentationClock: vi.fn() }));

/** Applies the produced translate/scale/translate chain to an x coordinate. */
function stageX(transform: string, x: number): number {
  const [outer, scale, inner] = [...transform.matchAll(/\(([^)]+)\)/g)].map(match =>
    Number((match[1] ?? '').split(' ')[0])
  );
  return (outer ?? NaN) + (scale ?? NaN) * ((inner ?? NaN) + x);
}

describe('target strength cover', () => {
  it('keeps the right end fixed inside the bar and grows leftward with depletion', () => {
    const edges = (percent: number | null) => {
      const transform = strengthCoverTransform(percent);
      return [stageX(transform, -85.6), stageX(transform, -35.6)];
    };
    // Unscaled source rectangle: (4.05..54.05) on the stage.
    expect(edges(100)[0]).toBeCloseTo(4.05);
    expect(edges(100)[1]).toBeCloseTo(54.05);
    expect(edges(null)).toEqual(edges(100));
    // Half depletion covers the right half of the bar and never passes its end.
    expect(edges(50)[0]).toBeCloseTo(29);
    expect(edges(50)[1]).toBeCloseTo(54);
    expect(edges(0)[0]).toBeCloseTo(53.95);
    expect(edges(0)[1]).toBeCloseTo(53.95);
  });
});

it('blends the slide in either direction and hides closing ink only on the committed endpoint', () => {
  const controller = createTacticalController();
  const target: TacticalReadModel = {
    id: 'entity-7',
    asset: 'target-pic-7.svg',
    label: 'Runabout',
    coverPercent: 50,
    disabled: false,
    arrowDegrees: 90,
  };
  const draw = (model: TacticalReadModel | null, fraction: number) => {
    vi.mocked(createTacticalController).mockReturnValueOnce(controller);
    vi.mocked(usePresentationClock).mockReturnValueOnce(fraction);
    if (model === null) {
      // Static rendering skips effects. Seed the ref with the previous target's ink.
      vi.mocked(useRef).mockReturnValueOnce({ current: target });
    }
    return renderToStaticMarkup(<TacticalPresentation model={model} available framesPerSecond={13} onScan={() => {}} />);
  };

  controller.select(true);
  controller.advance();
  const opening = draw(target, 0.5);
  expect(opening).toContain('data-target-parent-y="480"');
  expect(opening).toContain('translate(0 60)');
  expect(opening).toContain('aria-label="Scan selected target" aria-disabled="false"');
  expect(usePresentationClock).toHaveBeenLastCalledWith(true, 13, controller.advance, undefined, true);

  controller.select(false);
  const closing = draw(null, 0.5);
  expect(closing).toContain('data-target-parent-y="480"');
  expect(closing).toContain('translate(0 80)');
  expect(closing).toContain('aria-label="Scan selected target" aria-disabled="true"');
  const visuallyClosed = draw(null, 1);
  expect(visuallyClosed).toContain('data-target-parent-y="480"');
  expect(visuallyClosed).toContain('translate(0 90)');
  expect(controller.getSnapshot()).toEqual({ open: false, parentY: 480 });

  controller.advance();
  expect(controller.getSnapshot()).toEqual({ open: false, parentY: 500 });
  expect(draw(null, 0)).toBe('');
  expect(usePresentationClock).toHaveBeenLastCalledWith(false, 13, controller.advance, undefined, false);
});

it('continues a mid-interval reversal from the position last drawn', () => {
  const controller = createTacticalController();
  const target: TacticalReadModel = {
    id: 'entity-7',
    asset: 'target-pic-7.svg',
    label: 'Runabout',
    coverPercent: 50,
    disabled: false,
    arrowDegrees: 90,
  };
  // Persistent refs across static renders, in hook call order.
  const refs: { current: unknown }[] = [];
  let call = 0;
  vi.mocked(useRef).mockImplementation(
    ((initial: unknown) => (refs[call++] ??= { current: initial })) as typeof useRef
  );
  const drawnY = (model: TacticalReadModel | null, fraction: number) => {
    call = 0;
    vi.mocked(createTacticalController).mockReturnValueOnce(controller);
    vi.mocked(usePresentationClock).mockReturnValueOnce(fraction);
    const markup = renderToStaticMarkup(<TacticalPresentation model={model} available framesPerSecond={13} />);
    // Static rendering skips effects: retain the target's ink by hand.
    refs[0]!.current = target;
    return Number(/translate\(0 ([-\d.]+)\)/.exec(markup)?.[1]);
  };
  try {
    controller.select(true);
    controller.advance();
    // Opening from the committed 480 toward 460: 0.9 of the way.
    expect(drawnY(target, 0.9)).toBeCloseTo(52);
    controller.select(false);
    // Same interval, new endpoint: no jump; then on to the next commit (500).
    expect(drawnY(null, 0.9)).toBeCloseTo(52);
    expect(drawnY(null, 0.95)).toBeCloseTo(71);
    expect(drawnY(null, 1)).toBeCloseTo(90);
    expect(controller.getSnapshot()).toEqual({ open: false, parentY: 480 });
  } finally {
    vi.mocked(useRef).mockRestore();
  }
});
