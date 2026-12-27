/** Planet service key timing and input ownership, mounted with React itself.
 * The XML host supplies nodes only; keys arrive as window events. */
import { DOMImplementation } from '@xmldom/xmldom';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { contactOwnsKey, planetServiceForKey, usePlanetServiceKeys, type PlanetService } from './contact-keys';

const roots = new Set<Root>();
afterEach(async () => {
  await act(async () => roots.forEach(root => root.unmount()));
  roots.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function Keys(props: { readonly enabled: boolean; readonly onService: (service: PlanetService) => void }) {
  usePlanetServiceKeys(props.enabled, 100, props.onService);
  return null;
}

function fixture() {
  vi.useFakeTimers();
  const document = new DOMImplementation().createDocument('http://www.w3.org/1999/xhtml', 'main', null);
  const window = Object.assign(new EventTarget(), {
    document,
    HTMLIFrameElement: class {},
    setInterval: (callback: () => void, ms: number) => setInterval(callback, ms),
    clearInterval: (id: number) => clearInterval(id),
  });
  Object.assign(document, { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  Object.assign(document.documentElement, { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', window);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.documentElement);
  roots.add(root);
  const onService = vi.fn<(service: PlanetService) => void>();
  const render = (enabled = true) => act(async () => root.render(<Keys enabled={enabled} onService={onService} />));
  const key = (type: 'keydown' | 'keyup', key: string, extra: Record<string, unknown> = {}) => {
    const event = Object.assign(new Event(type, { cancelable: true }), { key, repeat: false, ...extra });
    window.dispatchEvent(event);
    return event;
  };
  return { window, render, onService, key };
}

describe('planet service keys', () => {
  it('maps R, A and D in either case and ignores other letters', () => {
    const event = (key: string) => ({ key }) as KeyboardEvent;
    expect(['r', 'A', 'd', 'q', 'x'].map(key => planetServiceForKey(event(key)))).toEqual([
      'repair',
      'antimatter',
      'deuranium',
      null,
      null,
    ]);
  });

  it('acts on press and repeats a held purchase on the panel cadence until release', async () => {
    const f = fixture();
    await f.render();
    expect(f.key('keydown', 'd').defaultPrevented).toBe(true);
    expect(f.onService).toHaveBeenCalledTimes(1);
    // Browser auto-repeat never adds purchases; only the panel cadence does.
    f.key('keydown', 'd', { repeat: true });
    expect(f.onService).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(250);
    expect(f.onService.mock.calls).toEqual([['deuranium'], ['deuranium'], ['deuranium']]);
    f.key('keyup', 'd');
    vi.advanceTimersByTime(1000);
    expect(f.onService).toHaveBeenCalledTimes(3);
  });

  it('repairs once per press, since repair closes the panel', async () => {
    const f = fixture();
    await f.render();
    f.key('keydown', 'R');
    vi.advanceTimersByTime(1000);
    expect(f.onService.mock.calls).toEqual([['repair']]);
  });

  it('stops every held key on focus loss, disablement and unmount', async () => {
    const f = fixture();
    await f.render();
    f.key('keydown', 'a');
    f.window.dispatchEvent(new Event('blur'));
    vi.advanceTimersByTime(1000);
    expect(f.onService).toHaveBeenCalledTimes(1);
    f.key('keydown', 'a');
    await f.render(false);
    vi.advanceTimersByTime(1000);
    expect(f.onService).toHaveBeenCalledTimes(2);
    f.key('keydown', 'a');
    expect(f.onService).toHaveBeenCalledTimes(2);
  });

  it('leaves chords and handled events to their owners', async () => {
    const f = fixture();
    await f.render();
    expect(f.key('keydown', 'a', { ctrlKey: true }).defaultPrevented).toBe(false);
    f.key('keydown', 'd', { altKey: true });
    f.key('keydown', 'r', { metaKey: true });
    const handled = Object.assign(new Event('keydown', { cancelable: true }), { key: 'a', repeat: false });
    handled.preventDefault();
    f.window.dispatchEvent(handled);
    expect(f.onService).not.toHaveBeenCalled();
  });
});

describe('communication key ownership', () => {
  const event = (path: unknown[], target: unknown = path[0] ?? null) =>
    ({
      defaultPrevented: false,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
      target,
      composedPath: () => path,
    }) as unknown as KeyboardEvent;
  /** A focused element matching selectors that contain `owner`. */
  const element = (owner: string) => ({ closest: (selector: string) => (selector.includes(owner) ? {} : null) });
  const panelControl = {
    closest: (selector: string) =>
      selector === '[data-contact-kind] [data-source-control]' || selector.includes('[role="button"]') ? {} : null,
  };

  it('accepts keys from the stage and from the panel controls, but not from other controls', () => {
    expect(contactOwnsKey(event([]))).toBe(true);
    // Exit takes focus when the panel opens; the panel keys must still work.
    expect(contactOwnsKey(event([panelControl]))).toBe(true);
    // A focused outside button or text box owns its own keys.
    expect(contactOwnsKey(event([element('button')]))).toBe(false);
    expect(contactOwnsKey(event([element('textarea')]))).toBe(false);
    expect(contactOwnsKey({ ...event([]), ctrlKey: true } as KeyboardEvent)).toBe(false);
  });
});
