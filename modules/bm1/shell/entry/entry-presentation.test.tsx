/** Mounted effects and unmount cleanup use React itself. The XML host supplies
 * nodes only; these tests make no browser input or rasterization claim. */
import { DOMImplementation } from '@xmldom/xmldom';
import { act, Profiler, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GameModuleSchema } from '@engine/content/schemas/game-module';
import pack from '../../public/game/module.json';
import { EntryPresentation } from './entry-presentation';
import type { StartupDependencies } from './startup-sequence';

const artwork = vi.hoisted(() => ({
  ready: 'ready' as 'ready' | 'loading' | 'failed',
  retry: vi.fn(),
}));
vi.mock('../artwork/use-artwork', () => ({ useArtwork: () => artwork }));

const definition = GameModuleSchema.parse(pack);
const roots = new Set<Root>();
afterEach(async () => {
  await act(async () => roots.forEach(root => root.unmount()));
  roots.clear();
  artwork.ready = 'ready';
  artwork.retry.mockClear();
  vi.unstubAllGlobals();
});

function fixture() {
  const document = new DOMImplementation().createDocument('http://www.w3.org/1999/xhtml', 'main', null);
  const host = document.documentElement;
  const createElement = document.createElement.bind(document);
  const createElementNS = document.createElementNS.bind(document);
  const properties = () => ({ style: {}, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  document.createElement = (tag: string) => Object.assign(createElement(tag), properties());
  Object.assign(document, {
    createElementNS: (namespace: string | null, tag: string) =>
      Object.assign(createElementNS(namespace, tag), properties()),
  });
  Object.assign(document, { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  Object.assign(host, { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  const window = Object.assign(new EventTarget(), { document, HTMLIFrameElement: class {} });
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', window);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let now = 0;
  vi.stubGlobal('performance', { now: () => now });
  let nextFrame = 0;
  const frames = new Map<number, FrameRequestCallback>();
  const request = vi.fn((callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  });
  const cancel = vi.fn((id: number) => frames.delete(id));
  vi.stubGlobal('requestAnimationFrame', request);
  vi.stubGlobal('cancelAnimationFrame', cancel);
  const root = createRoot(host);
  roots.add(root);
  const elements = () => Array.from(host.getElementsByTagName('*'));
  const stage = () => elements().find(element => element.hasAttribute('data-startup-phase'))!;
  const snapshots: string[] = [];
  return {
    root,
    host,
    window,
    frames,
    request,
    cancel,
    elements,
    stage,
    snapshots,
    render: async (prepare: StartupDependencies['prepare'], replayIntro = true, strict = false) => {
      const entry = (
        <Profiler
          id="entry"
          onRender={() => {
            snapshots.push(host.toString());
          }}
        >
          <EntryPresentation
            definition={definition}
            onStart={() => {}}
            saveTools={null}
            prepareGameplay={prepare}
            replayIntro={replayIntro}
          />
        </Profiler>
      );
      await act(async () => root.render(strict ? <StrictMode>{entry}</StrictMode> : entry));
    },
    tick: async (ms: number) => {
      now += ms;
      const callbacks = [...frames.values()];
      frames.clear();
      await act(async () => callbacks.forEach(callback => callback(now)));
    },
    unmount: async () => {
      await act(async () => root.unmount());
      roots.delete(root);
    },
  };
}

describe('mounted entry startup', () => {
  it('initialises a ready return on loading without rendering a download indicator', async () => {
    const f = fixture();
    await f.render(async () => {}, false);
    const markup = f.snapshots[0]!;
    expect(markup).toContain('data-startup-phase="loading"');
    expect(markup).not.toContain('bm1-startup-preloader');
    expect(markup).toContain('Ship/Station Data');
  });

  it('never paints the preloader when the artwork is already ready', async () => {
    const f = fixture();
    await f.render(async () => {});
    expect(f.snapshots.every(markup => !markup.includes('bm1-startup-preloader'))).toBe(true);
  });

  it('mounts menu controls only after the background fade finishes', async () => {
    const f = fixture();
    await f.render(async () => {}, false);
    expect(f.stage().getAttribute('data-startup-phase')).toBe('menu-fade');
    expect(f.elements().filter(element => element.hasAttribute('data-source-control'))).toHaveLength(0);
    expect(f.elements().some(element => element.tagName === 'image')).toBe(true);
    await f.tick(847);
    expect(f.stage().getAttribute('data-startup-phase')).toBe('menu');
    expect(f.elements().filter(element => element.hasAttribute('data-source-control'))).toHaveLength(4);
  });

  it('stops the display loop after artwork failure and resumes when Retry starts loading', async () => {
    const f = fixture();
    artwork.ready = 'loading';
    const prepare = vi.fn(async () => {});
    await f.render(prepare);
    expect(f.frames.size).toBe(1);
    artwork.ready = 'failed';
    await f.render(prepare);
    expect(f.frames.size).toBe(0);
    const requests = f.request.mock.calls.length;
    await f.tick(5000);
    expect(f.request).toHaveBeenCalledTimes(requests);
    expect(f.stage().getAttribute('aria-busy')).toBe('false');
    expect(f.host.textContent).toContain('Menu artwork could not be loaded.');
    artwork.ready = 'loading';
    await f.render(prepare);
    expect(f.frames.size).toBe(1);
    artwork.ready = 'ready';
    await f.render(prepare);
    expect(f.stage().getAttribute('data-startup-phase')).toBe('intro');
    expect(prepare).toHaveBeenCalledOnce();
  });

  it('exposes changing loading-stage text and clears busy before a preparation failure alert', async () => {
    const f = fixture();
    let progress!: (fraction: number) => void;
    let reject!: () => void;
    const prepare: StartupDependencies['prepare'] = report => {
      progress = report;
      return new Promise<void>((_resolve, fail) => {
        reject = fail;
      });
    };
    await f.render(prepare, false);
    const status = () => f.elements().find(element => element.getAttribute('role') === 'status')!;
    expect(status().textContent).toBe('Ship/Station Data');
    await act(async () => progress(0.5));
    expect(status().textContent).toBe('Communication Data');
    await act(async () => reject());
    expect(f.stage().getAttribute('aria-busy')).toBe('false');
    expect(f.elements().find(element => element.getAttribute('role') === 'alert')?.textContent).toContain(
      'Game data could not be prepared.'
    );
    artwork.ready = 'loading';
    await f.render(prepare, false);
    expect(f.stage().getAttribute('aria-busy')).toBe('false');
  });

  it.each([false, true])('disposes pending preparation on real unmount (StrictMode %s)', async strict => {
    const f = fixture();
    let signal!: AbortSignal;
    let progress!: (fraction: number) => void;
    let complete!: () => void;
    const abort = vi.fn();
    const prepare = vi.fn<StartupDependencies['prepare']>((report, lifetime) => {
      signal = lifetime;
      progress = report;
      lifetime.addEventListener('abort', abort);
      return new Promise<void>(resolve => {
        complete = resolve;
      });
    });
    await f.render(prepare, true, strict);
    expect(f.stage().getAttribute('data-startup-phase')).toBe('intro');
    expect(prepare).toHaveBeenCalledOnce();
    expect(signal.aborted).toBe(false);
    await act(async () => progress(0.5));
    await f.unmount();
    expect(signal.aborted).toBe(true);
    expect(abort).toHaveBeenCalledOnce();
    expect(f.frames.size).toBe(0);
    await act(async () => {
      progress(1);
      complete();
    });
    expect(f.host.childNodes.length).toBe(0);
    expect(f.frames.size).toBe(0);
  });
});
