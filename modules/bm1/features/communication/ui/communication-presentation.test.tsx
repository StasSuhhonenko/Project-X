/** Isolated mounted-effect contract. Native focus/pointer/audio acceptance is
 * separately owned by the production browser review; this is not a DOM emulator. */
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePresentationClock } from '../../../shell/use-presentation-clock';
import { createCommunicationController } from './communication-controller';
import { CommunicationPresentation } from './communication-presentation';

const hooks = vi.hoisted(() => ({
  refs: [] as { current: unknown }[],
  cursor: 0,
  effects: [] as (() => void | (() => void))[],
}));
vi.mock('react', async importOriginal => ({
  ...(await importOriginal<typeof import('react')>()),
  useRef: (initial: unknown) => {
    const index = hooks.cursor++;
    return (hooks.refs[index] ??= { current: initial });
  },
  useState: (initial: unknown) => [initial, vi.fn()],
  useEffect: (effect: () => void | (() => void)) => {
    hooks.effects.push(effect);
  },
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
}));
vi.mock('react-dom', () => ({ createPortal: (element: unknown) => element }));
vi.mock('../../../shell/use-presentation-clock', async importOriginal => ({
  usePresentationClock: vi.fn(
    (await importOriginal<typeof import('../../../shell/use-presentation-clock')>()).usePresentationClock
  ),
}));

const report = (sequence: number) => ({ sequence, code: 'fleet-response', message: 'Fleet response.' });
class TestElement {
  isConnected = true;
  focus = vi.fn();
  constructor(
    readonly owned = false,
    readonly oldContact = false
  ) {}
  closest(selector: string) {
    if (selector.startsWith('[data-contact-kind]')) return this.oldContact ? this : null;
    return this.owned ? this : null;
  }
}
afterEach(() => {
  vi.unstubAllGlobals();
  hooks.refs = [];
  hooks.cursor = 0;
  hooks.effects = [];
});

function setup() {
  const controller = createCommunicationController(null);
  controller.observe(report(1), true);
  const opener = new TestElement();
  const exit = new TestElement(true);
  const stage = new TestElement();
  const panel = { querySelector: () => exit, contains: (target: unknown) => target === exit };
  const listeners = new Map<string, (event: KeyboardEvent) => void>();
  let tick: () => void = () => {};
  const clearInterval = vi.fn();
  const documentState = { activeElement: opener, visibilityState: 'visible', hasFocus: () => true };
  vi.stubGlobal('Element', TestElement);
  vi.stubGlobal('HTMLElement', TestElement);
  vi.stubGlobal('SVGElement', TestElement);
  vi.stubGlobal('document', documentState);
  vi.stubGlobal('window', {
    setInterval: (callback: () => void) => {
      tick = callback;
      return 10;
    },
    clearInterval,
    addEventListener: (name: string, callback: (event: KeyboardEvent) => void) => listeners.set(name, callback),
    removeEventListener: (name: string, callback: (event: KeyboardEvent) => void) => {
      if (listeners.get(name) === callback) listeners.delete(name);
    },
  });
  const onPlayCue = vi.fn();
  const overlay = { closest: () => stage } as unknown as HTMLElement;
  const render = (available = true) => {
    hooks.cursor = 0;
    hooks.effects = [];
    const element = CommunicationPresentation({
      controller,
      available,
      overlay,
      framesPerSecond: 13,
      onPlayCue,
    }) as unknown as ReactElement<{
      ref: { current: unknown };
      'data-communication-scale': number;
      children: ReactElement<{ transform: string; children: ReactElement[][] }>;
    }> | null;
    if (element) element.props.ref.current = panel;
    const cleanups = hooks.effects.map(effect => effect()).filter((value): value is () => void => Boolean(value));
    return { element, cleanup: () => cleanups.forEach(cleanup => cleanup()) };
  };
  const key = (target: TestElement, extra: object = {}) => {
    const event = {
      key: 'q',
      target,
      defaultPrevented: false,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
      composedPath: () => [target],
      preventDefault: vi.fn(),
      ...extra,
    };
    listeners.get('keydown')?.(event as unknown as KeyboardEvent);
    return event;
  };
  return {
    controller,
    opener,
    exit,
    stage,
    listeners,
    documentState,
    clearInterval,
    onPlayCue,
    render,
    key,
    tick: () => tick(),
  };
}

describe('fleet report mounted ownership', () => {
  it('blends the report transform while the controller and scale attribute stay stepped', () => {
    const harness = setup();
    harness.controller.advance();
    vi.mocked(usePresentationClock).mockReturnValueOnce(0.5);
    const { element, cleanup } = harness.render();
    expect(usePresentationClock).toHaveBeenLastCalledWith(true, 13, harness.controller.advance, 1, true);
    expect(element!.props['data-communication-scale']).toBe(20);
    expect(element!.props.children.props.transform).toBe('translate(303 110) scale(0.3) translate(-303 -110)');
    expect(harness.controller.getSnapshot().scale).toBe(20);
    cleanup();
  });
  it('focuses original Close, routes Q on its own source control and releases clock/listener/focus', () => {
    const harness = setup();
    const mounted = harness.render();
    expect(harness.exit.focus).toHaveBeenCalledOnce();
    expect(harness.onPlayCue).toHaveBeenCalledExactlyOnceWith(1);
    harness.tick();
    expect(harness.controller.getSnapshot().scale).toBe(20);
    harness.documentState.visibilityState = 'hidden';
    harness.tick();
    expect(harness.controller.getSnapshot().scale).toBe(20);
    const event = harness.key(harness.exit);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(harness.controller.getSnapshot().report).toBeNull();
    mounted.cleanup();
    expect(harness.listeners.size).toBe(0);
    expect(harness.clearInterval).toHaveBeenCalledExactlyOnceWith(10);
    expect(harness.opener.focus).toHaveBeenCalledOnce();
  });
  it('respects unrelated editable controls/modifiers and keeps explicit source Close local', () => {
    const harness = setup();
    const mounted = harness.render();
    harness.key(new TestElement(true));
    harness.key(harness.exit, { ctrlKey: true });
    expect(harness.controller.getSnapshot().report?.sequence).toBe(1);
    // Invoke the exact Close control intent rather than a simulation command.
    const children = mounted.element!.props.children.props.children;
    const control = children[3]![0] as ReactElement<{ onActivate: () => void }>;
    control.props.onActivate();
    expect(harness.controller.getSnapshot()).toMatchObject({ observed: 1, report: null });
    mounted.cleanup();
  });
  it('restores stable stage when replacing a disconnected contact, repeats cue only for a later sequence and disposes on unavailable/unmount', () => {
    const harness = setup();
    const oldContact = new TestElement(true, true);
    oldContact.isConnected = false;
    harness.documentState.activeElement = oldContact;
    const first = harness.render();
    first.cleanup();
    expect(harness.stage.focus).toHaveBeenCalledOnce();
    const retry = harness.render();
    retry.cleanup();
    expect(harness.onPlayCue).toHaveBeenCalledTimes(1);
    harness.controller.observe(report(2), true);
    const second = harness.render();
    second.cleanup();
    expect(harness.onPlayCue).toHaveBeenCalledTimes(2);
    expect(harness.onPlayCue).toHaveBeenLastCalledWith(2);
    const unavailable = harness.render(false);
    expect(unavailable.element).toBeNull();
    expect(harness.listeners.size).toBe(0);
  });
});
