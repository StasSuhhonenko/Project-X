/** Exercise real presentation handlers and glyph windows with isolated React hook cells. */
import { createRequire } from 'node:module';
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HudGlyphField, layoutHudText } from '../../../shell/hud/hud-glyphs';
import { SourceControl } from '../../../shell/source-control';
import { hasRecoveryEvidence } from '../../../tests/recovery-evidence';
import { ArrivalReport } from './arrival-report';
import { arrivalReportLayout, arrivalScrollbarLayout } from './arrival-report-layout';
import skins from './arrival-scrollbar-data.json';
import { travelContent } from './travel-content';
import { TravelPresentation } from './travel-presentation';
import { travelReport, type TravelFacts } from './travel-read-model';

const hooks = vi.hoisted(() => ({ cursor: 0, values: [] as unknown[], effects: [] as (() => (() => void) | void)[] }));
vi.mock('react', async original => ({
  ...(await original<typeof import('react')>()),
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial;
    return [
      hooks.values[index],
      (next: unknown) => {
        hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next;
      },
    ];
  },
  useRef: (initial: unknown) => {
    const index = hooks.cursor++;
    return (hooks.values[index] ??= { current: initial });
  },
  useId: () => 'report-clip',
  useMemo: (compute: () => unknown) => compute(),
  useEffect: (effect: () => (() => void) | void) => {
    hooks.effects.push(effect);
  },
}));
vi.mock('react-dom', () => ({ createPortal: (element: unknown) => element }));

beforeEach(() => {
  hooks.cursor = 0;
  hooks.values = [];
  hooks.effects = [];
  vi.useFakeTimers();
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  return Children.toArray(node).flatMap(child => {
    if (!isValidElement<Record<string, unknown>>(child)) return [];
    return [child, ...elements(child.props.children as ReactNode)];
  });
}
const trip: TravelFacts = {
  operationId: 1,
  departureStartedAtMs: 0,
  originSystemId: 12,
  destinationSystemId: 1,
  playerDefinitionId: 25,
  originSpatial: null,
  durationDays: 31.9,
  advanceDays: 31,
  fuelResourceId: 'antimatter',
  fuelUnits: 3,
  arrivalDate: { major: 2903, minor: 34 },
};
const footer = 'No other events have occured.';
const mixedReport = travelReport({
  ...trip,
  arrivalNotices: [
    'Reports coming in of an attack on Earth by the Klingons.',
    'Reports coming in that 2 billion people have evacuated the planet Vulcan due to lack of protection.',
    ...Array.from({ length: 6 }, (_, index) => [
      `Station Mining ${index + 1}, a Ore Station in the Earth system has completed construction.`,
      'Population has increased on the planet Earth by 1 billion.',
      'Strength has increased on the planet Earth by 3.',
    ]).flat(),
    'The Enterprise reports profit of 20 bars of latinum from a trade mission to the Vulcan system.',
    'Your fleet has cost you 10 bars of latinum in maintenance.',
    'Your empire has generated 15 bars of latinum.',
    'Your ore stations have processed  5 tons of deuranium.',
    footer,
  ].map(message => ({ code: 'arrival-event', message })),
});
const render = (text = mixedReport, onContinue = vi.fn()) => {
  hooks.cursor = 0;
  return ArrivalReport({ text, onContinue });
};
const scrollbar = (tree: ReturnType<typeof render>) => elements(tree).find(el => el.props.role === 'scrollbar')!;
const pointer = (clientY: number) => ({
  button: 0,
  pointerId: 1,
  clientY,
  preventDefault: vi.fn(),
  currentTarget: { setPointerCapture: vi.fn(), getBoundingClientRect: () => ({ top: 0, height: 272.09930419921875 }) },
});
const key = (value: string) => ({ key: value, preventDefault: vi.fn(), stopPropagation: vi.fn() });

it('reveals the mixed report footer through the existing wrapped glyph lines after page scrolling', () => {
  const { maxLine, pageLines } = arrivalReportLayout(mixedReport);
  expect(maxLine).toBeGreaterThan(pageLines);
  const visibleGlyphs = (tree: ReturnType<typeof render>) => {
    const field = elements(tree).find(el => el.type === HudGlyphField)!;
    const ink = HudGlyphField(field.props as Parameters<typeof HudGlyphField>[0]);
    return elements(ink).filter(el => el.type === 'path');
  };
  const initial = render();
  const footerGlyphs = layoutHudText(travelContent.field, footer, travelContent.font);
  const paths = (tree: ReturnType<typeof render>) => visibleGlyphs(tree).map(el => el.props.d);
  expect(paths(initial).slice(-footerGlyphs.length)).not.toEqual(footerGlyphs.map(g => g.path));
  Array.from({ length: 10 }).forEach(() => render().props.onKeyDown(key('PageDown')));
  const last = render();
  expect(scrollbar(last).props['aria-valuenow']).toBe(maxLine);
  expect(paths(last).slice(-footerGlyphs.length)).toEqual(footerGlyphs.map(g => g.path));
  visibleGlyphs(last)
    .slice(-footerGlyphs.length)
    .forEach(el => {
      const baseline = Number(String(el.props.transform).match(/translate\([^ ]+ ([^)]+)\)/)![1]);
      expect(baseline).toBeGreaterThan(0);
      expect(baseline).toBeLessThan(travelContent.field.height);
    });
});

it('keeps short reports disabled and consumes report keys before they reach the HUD', () => {
  const text = travelReport({ ...trip, arrivalNotices: [{ code: 'arrival-event', message: footer }] });
  const tree = render(text);
  expect(scrollbar(tree).props['aria-disabled']).toBe(true);
  ['ArrowDown', 'PageDown', 'ArrowUp', 'PageUp', 'h'].forEach(value => {
    const event = key(value);
    tree.props.onKeyDown(event);
    expect(event.stopPropagation).toHaveBeenCalledOnce();
    expect(event.preventDefault).toHaveBeenCalledTimes(value === 'h' ? 0 : 1);
    const release = key(value);
    tree.props.onKeyUp(release);
    expect(release.stopPropagation).toHaveBeenCalledOnce();
  });
  (scrollbar(tree).props.onPointerDown as (event: unknown) => void)(pointer(270));
  expect(scrollbar(render(text)).props['aria-valuenow']).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it('ports arrow repeat, track pages, thumb drag, clamps and listener/timer disposal', () => {
  const bar = () => scrollbar(render()).props;
  expect(bar().style).toMatchObject({ pointerEvents: 'all', touchAction: 'none' });
  const down = pointer(270);
  (bar().onPointerDown as (event: unknown) => void)(down);
  expect(down.currentTarget.setPointerCapture).toHaveBeenCalledWith(1);
  expect(bar()['aria-valuenow']).toBe(1);
  vi.advanceTimersByTime(499);
  expect(bar()['aria-valuenow']).toBe(1);
  vi.advanceTimersByTime(1);
  expect(bar()['aria-valuenow']).toBe(2);
  vi.advanceTimersByTime(35);
  expect(bar()['aria-valuenow']).toBe(3);
  (bar().onPointerUp as () => void)();
  expect(vi.getTimerCount()).toBe(0);
  (bar().onPointerDown as (event: unknown) => void)(pointer(250));
  expect(bar()['aria-valuenow']).toBe(3 + arrivalReportLayout(mixedReport).pageLines);
  (bar().onPointerCancel as () => void)();
  const { maxLine, pageLines } = arrivalReportLayout(mixedReport);
  const thumb = arrivalScrollbarLayout(maxLine, pageLines, Number(bar()['aria-valuenow']));
  (bar().onPointerDown as (event: unknown) => void)(pointer(thumb.thumbY + 1));
  (bar().onPointerMove as (event: unknown) => void)(pointer(1000));
  expect(bar()['aria-valuenow']).toBe(maxLine);
  (bar().onPointerMove as (event: unknown) => void)(pointer(-1000));
  expect(bar()['aria-valuenow']).toBe(0);
  (bar().onLostPointerCapture as () => void)();
  (bar().onPointerDown as (event: unknown) => void)(pointer(270));
  const cleanup = hooks.effects[0]!();
  expect(window.addEventListener).toHaveBeenCalledWith('blur', expect.any(Function));
  cleanup!();
  expect(window.removeEventListener).toHaveBeenCalledWith('blur', expect.any(Function));
  expect(vi.getTimerCount()).toBe(0);
});

it('retains Continue click and Enter release behavior after scrolling, and fresh mounts reset', () => {
  const onContinue = vi.fn();
  render().props.onKeyDown(key('PageDown'));
  const tree = render(mixedReport, onContinue);
  const control = elements(tree).find(el => el.type === SourceControl)!;
  expect(control.props.label).toBe('Continue after arrival');
  // Isolate this control's hook cells, as React does for the mounted child.
  hooks.values = [];
  hooks.cursor = 0;
  const button = SourceControl(control.props as Parameters<typeof SourceControl>[0]);
  expect(button.props.tabIndex).toBe(0);
  button.props.onClick({ shiftKey: false });
  button.props.onKeyDown({ ...key('Enter'), repeat: false });
  expect(onContinue).toHaveBeenCalledTimes(1);
  button.props.onKeyUp(key('Enter'));
  expect(onContinue).toHaveBeenCalledTimes(2);
  hooks.values = [];
  expect(scrollbar(render()).props['aria-valuenow']).toBe(0);
});

it('keys each report by journey and keeps the existing Continue focus effect', () => {
  const travel = {
    ...trip,
    originSpatial: {
      x: 298,
      y: 195,
      headingDegrees: 90,
      zoom: 2,
      width: 10,
      height: 20,
      boundsWidth: 20,
      boundsHeight: 10,
    },
  };
  const draw = (operationId: number) => {
    hooks.cursor = 0;
    return TravelPresentation({
      travel: { ...travel, operationId },
      routePhase: 'ready',
      available: true,
      overlay: {} as HTMLElement,
      onDismissTravel: vi.fn(),
    });
  };
  const initial = draw(1);
  expect(elements(initial).find(el => el.type === ArrivalReport)!.key).toContain('1');
  const focus = vi.fn();
  const stage = elements(initial).find(el => el.type === 'svg')!;
  (stage.props.ref as { current: unknown }).current = { querySelector: () => ({ focus }) };
  hooks.effects[1]!();
  expect(focus).toHaveBeenCalledOnce();
  const next = draw(2);
  expect(elements(next).find(el => el.type === ArrivalReport)!.key).toContain('2');
});

it.skipIf(!hasRecoveryEvidence)(
  'reproduces all scrollbar skins from preserved source, without executable or platform-font ink',
  () => {
    const require = createRequire(import.meta.url);
    const recovered = require('../../../tools/recover-bm1-exceptional-glyph-baselines.cjs').build({
      arrivalScrollbarSkins: true,
    });
    expect(recovered.arrivalScrollbarSkins).toEqual(skins);
    Object.values(skins)
      .flat()
      .forEach(body => expect(body).not.toMatch(/<script\b|<text\b|<foreignObject\b/));
  }
);
