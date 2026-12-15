/** Route tests invoke the actual source controls; native playback remains a browser gate. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isValidElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ConstructionView } from '@engine/ui/construction-view';
import { createHudController, visibleHudInventory } from '../../../shell/hud/hud-controller';
import { usePresentationClock } from '../../../shell/use-presentation-clock';
import { hasRecoveryEvidence } from '../../../tests/recovery-evidence';
import { constructionContent, ConstructionContentSchema } from './construction-content';
import {
  constructionNoticeRoute,
  createConstructionController,
  incompleteStationReport,
  presentConstructionNotice,
} from './construction-controller';
import { ConstructionHud } from './construction-hud';
import { ConstructionArtwork, ConstructionPresentation } from './construction-presentation';
import { PlanOffers } from './plan-offers';

vi.mock('../../../shell/artwork/runtime-assets', () => ({ runtimeAssetUrl: (file: string) => '/game/' + file }));
const hooks = vi.hoisted(() => ({ effects: [] as (() => void | (() => void))[] }));
vi.mock('react', async importOriginal => ({
  ...(await importOriginal<typeof import('react')>()),
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
  useRef: () => ({ current: null }),
  useEffect: (effect: () => void | (() => void)) => hooks.effects.push(effect),
}));
vi.mock('react-dom', () => ({ createPortal: (element: unknown) => element }));
vi.mock('../../../shell/use-presentation-clock', () => ({ usePresentationClock: vi.fn(() => 0) }));
const binding = { revision: 2, sessionRevision: 3 };
const draft = { ...binding, planIndex: 4, structureDefinitionId: 70, name: 'Alpha-4', destinationSystemId: null };
const plan = { structureDefinitionId: 70, name: 'Human Starbase', basePrice: 2000, constructionScale: 2 };
const description = 'A source description for the offered structure.';
const view = (governmentId = 1) =>
  ({
    ...binding,
    systemId: 1,
    governmentId,
    stationEntityId: 'entity-1',
    plans: Array.from({ length: 9 }, (_, index) =>
      index === 4 ? { ...plan, deleteIntent: { ...binding, planIndex: index, structureDefinitionId: 70 } } : null
    ),
    sites: [],
    offers: [
      null,
      {
        ...plan,
        description,
        offerIndex: 1,
        price: { resourceId: 'latinum', amount: 2023 },
        purchaseIntent: { ...binding, stationEntityId: 'entity-1', offerIndex: 1, structureDefinitionId: 70 },
      },
      null,
      null,
      null,
      null,
    ],
  }) satisfies ConstructionView;
function elements(node: unknown): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children)];
}
function control(node: unknown, label: string) {
  return elements(node).find(element => element.props.label === label)!.props.onActivate as (event: {
    shiftKey: boolean;
  }) => void;
}
describe('Construction panel routes', () => {
  it('retains the active HUD panel and switches plans/equipment without overpainting', () => {
    const hud = createHudController();
    hud.activate('cargo');
    hud.activate('build');
    expect(hud.getSnapshot()).toMatchObject({ section: 'cargo', menu: 2, inventory: 'plans' });
    expect(visibleHudInventory(hud.getSnapshot())).toBe('plans');
    expect(visibleHudInventory({ ...hud.getSnapshot(), section: 'default' })).toBe('plans');
    expect(visibleHudInventory({ ...hud.getSnapshot(), menu: 1 })).toBeNull();
    hud.activate('load-slot-2');
    expect(hud.getSnapshot()).toMatchObject({ section: 'default', menu: 2, inventory: 'equipment', firingChannel: 1 });
    expect(visibleHudInventory(hud.getSnapshot())).toBe('equipment');
  });
  it('projects nine source positions and frame100 holes; release opens and Shift deletes only', () => {
    const onOpen = vi.fn(),
      onDelete = vi.fn(() => true),
      onHint = vi.fn();
    const props = { view: view(), onOpen, onDelete, onHint };
    const markup = renderToStaticMarkup(<ConstructionHud {...props} />);
    expect(markup.match(/data-plan-slot=/g)).toHaveLength(9);
    expect(markup.match(/data-selector-frame="100"/g)).toHaveLength(8);
    const node = ConstructionHud(props);
    control(node, 'Build a Human Starbase')({ shiftKey: false });
    expect(onOpen).toHaveBeenCalledWith(4);
    control(node, 'Build a Human Starbase')({ shiftKey: true });
    expect(onDelete).toHaveBeenCalledWith(4);
    expect(onHint).toHaveBeenLastCalledWith('Station plan deleted...');
    expect(onOpen).toHaveBeenCalledTimes(1);
    const slot = elements(node).find(element => element.props['data-plan-slot'] === 4)!;
    (slot.props.onPointerEnter as () => void)();
    expect(onHint).toHaveBeenLastCalledWith(
      'Build a Human Starbase at this location. Shift-Click to delete this plan.'
    );
    (slot.props.onPointerLeave as () => void)();
    expect(onHint).toHaveBeenLastCalledWith('');
  });
  it('opens the noneditable builder, grows to100, begins with its captured binding, and cancels', () => {
    const controller = createConstructionController();
    controller.open(draft);
    Array.from({ length: 8 }).forEach(() => controller.advance());
    expect(controller.getSnapshot().scale).toBe(100);
    const onBegin = vi.fn(() => false);
    const props = { controller, plans: view().plans, destinationNames: { 1: 'Earth' }, onBegin };
    const markup = renderToStaticMarkup(<ConstructionArtwork {...props} />);
    expect(markup).toContain('aria-label="Station builder"');
    expect(markup).not.toContain('<input');
    const fields = elements(ConstructionArtwork(props)).filter(element => element.props.field);
    expect(fields.find(element => (element.props.field as { variable: string }).variable === 'name')?.props.text).toBe(
      'Alpha-4'
    );
    expect(
      fields.find(element => (element.props.field as { variable: string }).variable === 'buildcost')?.props.text
    ).toBe('Needs 200 units of deuranium.\nConstruction will take 200 days.');
    control(ConstructionArtwork(props), 'Begin Build')({ shiftKey: false });
    expect(onBegin).toHaveBeenCalledWith(draft);
    expect(controller.getSnapshot().draft).toEqual(draft);
    control(ConstructionArtwork(props), 'Cancel Build')({ shiftKey: false });
    expect(controller.getSnapshot().draft).toBeNull();
  });
  it('wraps destination1..55 and resets undefined destinations without altering the world binding', () => {
    const controller = createConstructionController();
    controller.open({ ...draft, structureDefinitionId: 85, destinationSystemId: 1 });
    controller.destination(-1);
    expect(controller.getSnapshot().draft?.destinationSystemId).toBe(1);
    controller.destination(1);
    expect(controller.getSnapshot().draft?.destinationSystemId).toBe(2);
    controller.open({ ...draft, structureDefinitionId: 85, destinationSystemId: 51 });
    controller.destination(1);
    expect(controller.getSnapshot().draft).toMatchObject({ ...binding, destinationSystemId: 1 });
  });
  it('blends builder growth while keeping the scale, draft and attachment revision authored', () => {
    const controller = createConstructionController();
    controller.open(draft);
    controller.advance();
    const props = {
      controller,
      plans: view().plans,
      destinationNames: { 1: 'Earth' },
      available: true,
      overlay: {} as HTMLDivElement,
      framesPerSecond: 13,
    };
    vi.mocked(usePresentationClock).mockReturnValueOnce(0.5);
    const markup = renderToStaticMarkup(<ConstructionPresentation {...props} />);
    expect(markup).toContain('scale(0.3)');
    expect(markup).toContain('data-construction-scale="20"');
    expect(controller.getSnapshot()).toMatchObject({ draft, scale: 20, revision: 1 });
    expect(usePresentationClock).toHaveBeenLastCalledWith(true, 13, controller.advance, 1, true);

    Array.from({ length: 4 }, controller.advance);
    const settled = renderToStaticMarkup(<ConstructionPresentation {...props} />);
    expect(settled).toContain('scale(1)');
    expect(settled).toContain('data-construction-scale="100"');
    expect(usePresentationClock).toHaveBeenLastCalledWith(true, 13, controller.advance, 1, false);
    controller.close();
    expect(renderToStaticMarkup(<ConstructionPresentation {...props} />)).toBe('');
    expect(usePresentationClock).toHaveBeenLastCalledWith(false, 13, controller.advance, 1, false);
  });
  it('Q closes the mounted builder and releases its key listener and stage focus', () => {
    const controller = createConstructionController();
    controller.open(draft);
    const listeners = new Map<string, (event: KeyboardEvent) => void>();
    const focus = vi.fn();
    vi.stubGlobal('window', {
      addEventListener: (key: string, listener: (event: KeyboardEvent) => void) => listeners.set(key, listener),
      removeEventListener: (key: string) => listeners.delete(key),
    });
    hooks.effects = [];
    ConstructionPresentation({
      controller,
      plans: view().plans,
      destinationNames: { 1: 'Earth' },
      available: true,
      overlay: { closest: () => ({ focus }) } as unknown as HTMLDivElement,
      framesPerSecond: 13,
    });
    const cleanup = hooks.effects.map(effect => effect());
    const preventDefault = vi.fn();
    listeners.get('keydown')!({ key: 'Q', preventDefault } as unknown as KeyboardEvent);
    expect(controller.getSnapshot().draft).toBeNull();
    expect(preventDefault).toHaveBeenCalledOnce();
    cleanup.forEach(dispose => dispose?.());
    expect(listeners.size).toBe(0);
    expect(focus).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });
  it('keeps an open builder visible while real Q dispatch cannot claim disabled input', () => {
    const controller = createConstructionController();
    controller.open(draft);
    const target = new EventTarget();
    vi.stubGlobal('window', target);
    const props = {
      controller,
      plans: view().plans,
      destinationNames: { 1: 'Earth' },
      available: true,
      inputEnabled: false,
      overlay: { closest: () => ({ focus() {} }) } as unknown as HTMLDivElement,
      framesPerSecond: 13,
    };
    hooks.effects = [];
    const markup = renderToStaticMarkup(<ConstructionPresentation {...props} />);
    const cleanup = hooks.effects.map(effect => effect());
    const key = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Q' });
    target.dispatchEvent(key);
    expect(controller.getSnapshot().draft).toEqual(draft);
    expect(markup).toContain('data-construction-scale');
    expect(key.defaultPrevented).toBe(false);
    cleanup.forEach(dispose => dispose?.());
    vi.unstubAllGlobals();
  });
  it('type85 hides only the destination receiver and leaves both arrows actionable', () => {
    const controller = createConstructionController();
    controller.open({ ...draft, structureDefinitionId: 85, destinationSystemId: 1 });
    const plans = view().plans.map(plan => (plan ? { ...plan, structureDefinitionId: 85 } : null));
    const node = ConstructionArtwork({ controller, plans, destinationNames: { 1: 'Earth' } });
    expect(
      elements(node).some(element => (element.props.field as { variable?: string } | undefined)?.variable === 'loctext')
    ).toBe(false);
    expect(control(node, 'Previous destination')).toBeTypeOf('function');
    expect(control(node, 'Next destination')).toBeTypeOf('function');
  });
  it('routes start/unclaimed to event13, ore refusal to the HUD and keeps unrelated notices out', () => {
    const builder = createConstructionController();
    const hint = vi.fn(),
      event = vi.fn();
    builder.open(draft);
    presentConstructionNotice('construction-insufficient', 'Not enough ore', builder, hint, event);
    expect(builder.getSnapshot().draft).toEqual(draft);
    expect(hint).toHaveBeenCalledWith('Not enough ore');
    expect(event).not.toHaveBeenCalled();
    presentConstructionNotice('construction-unclaimed', 'Unclaimed', builder, hint, event);
    expect(builder.getSnapshot().draft).toBeNull();
    expect(event).toHaveBeenLastCalledWith('Unclaimed');
    builder.open(draft);
    presentConstructionNotice('construction-started', 'Started', builder, hint, event);
    expect(builder.getSnapshot().draft).toBeNull();
    expect(event).toHaveBeenLastCalledWith('Started');
    expect(constructionNoticeRoute('construction-started')).toBe('event');
    expect(constructionNoticeRoute('construction-unclaimed')).toBe('event');
    expect(constructionNoticeRoute('construction-insufficient')).toBe('hint');
    expect(constructionNoticeRoute('construction-complete')).toBeNull();
    expect(incompleteStationReport('Human Starbase', 3.5)).toBe(
      '...Scan complete...\n\nThis incomplete station is a Human Starbase...construction will be complete in 3.5 days.'
    );
  });
  it('preserves the shop source slot and exact rollover, closes only on accepted purchase', () => {
    const onPurchased = vi.fn(),
      onHint = vi.fn(),
      onPurchasePlan = vi.fn(() => false);
    const props = { construction: view(), onPurchased, onHint, onPurchasePlan };
    let node = PlanOffers(props);
    const slot = elements(node).find(element => element.props['data-plan-offer'] === 1)!;
    (slot.props.onPointerEnter as () => void)();
    expect(onHint).toHaveBeenLastCalledWith('Human Starbase - 2023 bars', description);
    control(node, 'Buy station plan Human Starbase')({ shiftKey: false });
    expect(onPurchased).not.toHaveBeenCalled();
    expect(onHint).toHaveBeenCalledTimes(1);
    onPurchasePlan.mockReturnValue(true);
    node = PlanOffers(props);
    control(node, 'Buy station plan Human Starbase')({ shiftKey: false });
    expect(onPurchasePlan).toHaveBeenLastCalledWith(view().offers[1]!.purchaseIntent);
    expect(onPurchased).toHaveBeenCalledOnce();
  });
  it('displays the government-16 source anomaly while keeping the latinum purchase quote', () => {
    const construction = view(16);
    const onHint = vi.fn();
    const onPurchasePlan = vi.fn(() => true);
    const node = PlanOffers({ construction, onHint, onPurchasePlan, onPurchased: vi.fn() });
    const slot = elements(node).find(element => element.props['data-plan-offer'] === 1)!;
    (slot.props.onFocus as () => void)();
    expect(onHint).toHaveBeenLastCalledWith('Human Starbase - 500 units of deuranium', description);
    expect(construction.offers[1]!.price).toEqual({ resourceId: 'latinum', amount: 2023 });
    control(node, 'Buy station plan Human Starbase')({ shiftKey: false });
    expect(onPurchasePlan).toHaveBeenCalledWith(construction.offers[1]!.purchaseIntent);
  });
  it('keeps all seven source fields and all selector bitmap layers including the empty frame', () => {
    expect(constructionContent.fields.map(record => record.field.offset)).toEqual([
      76719, 76834, 77102, 77364, 77484, 77865, 78243,
    ]);
    expect(constructionContent.icons.map(icon => icon.id)).toEqual(
      Array.from({ length: 31 }, (_, index) => index + 70)
    );
    expect(constructionContent.controls.map(control => control.offset)).toEqual([77055, 77322, 77698, 78076]);
    expect(
      ConstructionContentSchema.safeParse({ ...constructionContent, icons: [...constructionContent.icons].reverse() })
        .success
    ).toBe(false);
    expect(
      ConstructionContentSchema.safeParse({
        ...constructionContent,
        controls: constructionContent.controls.map(control => ({ ...control, right: control.left })),
      }).success
    ).toBe(false);
  });
  it.skipIf(!hasRecoveryEvidence)(
    'reproduces authenticated prepared bytes without writing and preserves both type85 bitmap layers',
    () => {
      expect(
        execFileSync(
          process.execPath,
          ['modules/bm1/recovery/ui/construction/prepare-construction-content.cjs', '--check'],
          { encoding: 'utf8' }
        )
      ).toContain('Prepared construction backing');
      const frame85 = readFileSync('modules/bm1/recovery/ui/construction-assets/plan-85.svg', 'utf8');
      expect(frame85.match(/<image /g)).toHaveLength(2);
      expect(
        readFileSync('modules/bm1/recovery/ui/construction-assets/construction-site.png').equals(
          readFileSync('analysis/bm1/media/Media-247.png')
        )
      ).toBe(true);
    }
  );
});
