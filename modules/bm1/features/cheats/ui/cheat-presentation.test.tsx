/** Mounted-effect and real textarea/control callbacks. Browser glyph/caret
 * rasterization remains the person-run acceptance gate. */
import { isValidElement, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { eventHasUiInputOwner } from '@engine/platform/keyboard/ui-input-ownership';
import { SourceControl } from '../../../shell/source-control';
import { usePresentationClock } from '../../../shell/use-presentation-clock';
import { cheatContent, CheatContentSchema } from './cheat-content';
import { createCheatController } from './cheat-controller';
import { CheatArtwork, CheatPresentation } from './cheat-presentation';

const hooks = vi.hoisted(() => ({
  refs: [] as { current: unknown }[],
  cursor: 0,
  effects: [] as (() => void | (() => void))[],
}));
vi.mock('react', async original => ({
  ...(await original<typeof import('react')>()),
  useRef: (initial: unknown) => (hooks.refs[hooks.cursor++] ??= { current: initial }),
  useState: (initial: unknown) => [initial, vi.fn()],
  useEffect: (effect: () => void | (() => void)) => hooks.effects.push(effect),
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
}));
vi.mock('react-dom', () => ({ createPortal: (element: unknown) => element }));
vi.mock('../../../shell/use-presentation-clock', async importOriginal => ({
  usePresentationClock: vi.fn(
    (await importOriginal<typeof import('../../../shell/use-presentation-clock')>()).usePresentationClock
  ),
}));
type Props = Record<string, unknown> & { children?: unknown };
function elements(node: unknown): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Props>(node)) return [];
  return [node, ...elements(node.props.children)];
}
afterEach(() => {
  hooks.refs = [];
  hooks.cursor = 0;
  hooks.effects = [];
  vi.unstubAllGlobals();
});

describe('Cheat console input ownership', () => {
  it('draws between committed frames without changing the observable scale or input ownership', () => {
    const controller = createCheatController();
    controller.open();
    controller.advance();
    vi.mocked(usePresentationClock).mockReturnValueOnce(0.5);
    const element = CheatPresentation({
      controller,
      overlay: {} as HTMLElement,
      available: true,
      framesPerSecond: 13,
      onPlayCue: vi.fn(),
    }) as ReactElement<Parameters<typeof CheatArtwork>[0]>;
    const tree = elements(CheatArtwork(element.props));
    expect(usePresentationClock).toHaveBeenLastCalledWith(true, 13, controller.advance, 1, true);
    expect(tree[0]!.props['data-cheat-scale']).toBe(20);
    expect(tree.find(node => node.type === 'g')!.props.transform).toBe(
      'translate(303 110) scale(0.3) translate(-303 -110)'
    );
    expect(tree.find(node => node.type === 'textarea')!.props['data-game-input']).toBe('blocked');
    expect(controller.getSnapshot().scale).toBe(20);
  });
  it('guards the field and Up geometry at the content boundary', () => {
    expect(
      CheatContentSchema.safeParse({ ...cheatContent, field: { ...cheatContent.field, variable: 'event' } }).success
    ).toBe(false);
    expect(
      CheatContentSchema.safeParse({ ...cheatContent, control: { ...cheatContent.control, right: 400 } }).success
    ).toBe(false);
    expect(
      CheatContentSchema.safeParse({ ...cheatContent, box: { ...cheatContent.box, stroke: [255, 0, 0, 255] } }).success
    ).toBe(false);
  });
  it('paints button, authored backing box, then field in compiled depth order', () => {
    const controller = createCheatController();
    controller.open();
    const tree = elements(CheatArtwork({ controller }));
    const order = tree
      .map(node =>
        node.type === 'image' ? 'button' : node.type === 'rect' ? 'box' : node.type === 'foreignObject' ? 'field' : null
      )
      .filter(Boolean);
    expect(order).toEqual(['button', 'box', 'field']);
    const box = tree.find(node => node.type === 'rect')!.props;
    expect(box).toMatchObject({
      x: 167.05,
      y: 100,
      width: 452 - 167.05,
      height: 21,
      fill: 'rgb(0 0 0)',
      stroke: 'rgb(153 0 0)',
      strokeWidth: 3,
      'data-source-shape': 31473,
    });
    // The field sits wholly inside the box interior.
    const field = cheatContent.field;
    expect(field.x).toBeGreaterThan(box.x as number);
    expect(field.x + field.width).toBeLessThan((box.x as number) + (box.width as number));
    expect(field.y + field.height).toBeLessThan((box.y as number) + (box.height as number));
  });
  it('focuses on open, plays comp3 once per opening and returns focus to stage on disposal', () => {
    const controller = createCheatController();
    controller.open();
    const focus = vi.fn(),
      stageFocus = vi.fn(),
      onPlayCue = vi.fn();
    const overlay = { closest: () => ({ focus: stageFocus }) } as unknown as HTMLElement;
    vi.stubGlobal('window', { setInterval: vi.fn(() => 1), clearInterval: vi.fn() });
    const render = () => {
      hooks.cursor = 0;
      hooks.effects = [];
      const element = CheatPresentation({ controller, overlay, available: true, framesPerSecond: 13, onPlayCue })!;
      (element as ReactElement<{ inputRef: { current: unknown } }>).props.inputRef.current = { focus };
      return hooks.effects.map(effect => effect()).filter((cleanup): cleanup is () => void => Boolean(cleanup));
    };
    const cleanups = render();
    expect(focus).toHaveBeenCalledOnce();
    expect(onPlayCue).toHaveBeenCalledExactlyOnceWith(1);
    cleanups.forEach(cleanup => cleanup());
    expect(stageFocus).toHaveBeenCalledOnce();
    render();
    expect(onPlayCue).toHaveBeenCalledTimes(1);
    controller.open();
    render();
    expect(onPlayCue).toHaveBeenLastCalledWith(2);
  });
  it.each([
    ['t', false, false],
    ['h', false, false],
    ['c', false, false],
    ['1', false, false],
    ['8', false, false],
    ['q', false, false],
    // Shift+Enter keeps the source line break; an IME composition owns its Enter.
    ['Enter', true, false],
    ['Enter', false, true],
  ])(
    'focused %s (shift %s, composing %s) stays in the field and cannot submit/close or drive shortcuts',
    (key, shiftKey, isComposing) => {
      const controller = createCheatController();
      controller.open();
      const submit = vi.fn(() => true);
      const tree = CheatArtwork({ controller, onSubmit: submit });
      const input = elements(tree).find(node => node.type === 'textarea')!;
      expect(input.props['data-game-input']).toBe('blocked');
      expect(input.props.wrap).toBe('soft');
      const event = { key, shiftKey, nativeEvent: { isComposing }, stopPropagation: vi.fn(), preventDefault: vi.fn() };
      (input.props.onKeyDown as (event: unknown) => void)(event);
      (input.props.onKeyUp as (event: unknown) => void)(event);
      expect(event.stopPropagation).toHaveBeenCalledTimes(2);
      expect(event.preventDefault).not.toHaveBeenCalled(); // Browser editing keeps the key.
      expect(submit).not.toHaveBeenCalled();
      expect(controller.getSnapshot().open).toBe(true);
      expect(
        elements(tree)
          .filter(node => node.type === SourceControl)
          .map(node => node.props.label)
      ).toEqual(['Submit cheat text']);
    }
  );
  it('marks textarea events as UI-owned for capture-phase game input, and submit uses the exact field text', () => {
    class Field {
      closest = () => this;
    }
    vi.stubGlobal('Element', Field);
    const field = new Field();
    expect(eventHasUiInputOwner({ target: field, composedPath: () => [field] } as unknown as KeyboardEvent)).toBe(true);
    const controller = createCheatController();
    controller.open();
    const onSubmit = vi.fn(() => false);
    const tree = CheatArtwork({ controller, onSubmit });
    const input = elements(tree).find(node => node.type === 'textarea')!;
    (input.props.onChange as (event: unknown) => void)({ currentTarget: { value: 'maxlat\n' } });
    const button = elements(tree).find(node => node.type === SourceControl)!;
    (button.props.onActivate as () => void)();
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ text: 'maxlat\n' });
    expect(controller.getSnapshot().open).toBe(false);
  });
  it('plain Enter submits the exact field text through the button path without inserting a line break', () => {
    const controller = createCheatController();
    controller.open();
    const onSubmit = vi.fn(() => true);
    const tree = CheatArtwork({ controller, onSubmit });
    const input = elements(tree).find(node => node.type === 'textarea')!;
    (input.props.onChange as (event: unknown) => void)({ currentTarget: { value: 'maxlat' } });
    const event = {
      key: 'Enter',
      shiftKey: false,
      nativeEvent: { isComposing: false },
      stopPropagation: vi.fn(),
      preventDefault: vi.fn(),
    };
    (input.props.onKeyDown as (event: unknown) => void)(event);
    expect(event.stopPropagation).toHaveBeenCalledOnce();
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ text: 'maxlat' });
    expect(controller.getSnapshot().open).toBe(false);
  });
});
