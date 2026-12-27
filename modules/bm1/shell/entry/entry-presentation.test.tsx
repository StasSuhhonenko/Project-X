/** Mounted effects and unmount cleanup use React itself. The XML host supplies
 * nodes only; these tests make no browser input or rasterization claim. */
import { DOMImplementation } from '@xmldom/xmldom';
import { act, Profiler, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GameModuleSchema } from '@engine/content/schemas/game-module';
import pack from '../../public/game/module.json';
import { createFakeSoundPlayer } from '../../tests/fake-sound-player';
import { createOptionsController } from '../options/options-controller';
import { EntryPresentation } from './entry-presentation';
import type { StartupDependencies } from './startup-sequence';

const artwork = vi.hoisted(() => ({
  ready: 'ready' as 'ready' | 'loading' | 'failed',
  retry: vi.fn(),
}));
vi.mock('../artwork/use-artwork', () => ({ useArtwork: () => artwork }));

const definition = GameModuleSchema.parse(pack);
/** The Engage button's source action on the launch screen. */
const ENGAGE = 36965;
const roots = new Set<Root>();
afterEach(async () => {
  await act(async () => roots.forEach(root => root.unmount()));
  roots.clear();
  artwork.ready = 'ready';
  artwork.retry.mockClear();
  vi.unstubAllGlobals();
});

function fixture() {
  const options = createOptionsController();
  const audio = createFakeSoundPlayer();
  const sound = audio.sound;
  const document = new DOMImplementation().createDocument('http://www.w3.org/1999/xhtml', 'main', null);
  const host = document.documentElement;
  const createElement = document.createElement.bind(document);
  const createElementNS = document.createElementNS.bind(document);
  const properties = () => ({ style: {}, focus: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() });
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
    options,
    audio,
    activate: async (offset: number, key?: string) => {
      const element = elements().find(element => element.getAttribute('data-source-control') === String(offset))!;
      const record = element as unknown as Record<string, unknown>;
      const props = record[Object.keys(record).find(key => key.startsWith('__reactProps'))!] as Record<
        string,
        (event: unknown) => void
      >;
      await act(async () => {
        if (key) {
          const event = { key, repeat: false, shiftKey: false, preventDefault() {} };
          props.onKeyDown!(event);
          props.onKeyUp!(event);
          return;
        }
        props.onClick!({ shiftKey: false });
      });
    },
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
            audioTools={<button>Mute browser sound</button>}
            sound={sound}
            options={options}
            onSourceCursorAttach={options.sourceCursorAttached}
            prepareGameplay={prepare}
            replayIntro={replayIntro}
          />
        </Profiler>
      );
      await act(async () => root.render(strict ? <StrictMode>{entry}</StrictMode> : entry));
    },
    /** A key press anywhere in the window, as the browser delivers it. */
    press: async (key: string, repeat = false) => {
      const event = Object.assign(new Event('keydown', { cancelable: true }), { key, repeat });
      await act(async () => window.dispatchEvent(event));
      return event.defaultPrevented;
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
  it('keeps menu music across subroutes and sounds only the authored entry releases', async () => {
    const f = fixture();
    await f.render(async () => {}, false, true);
    await f.tick(847);
    const menuRequests = () =>
      (f.audio.sound.setMusic as ReturnType<typeof vi.fn>).mock.calls.filter(([id]) => id === 'menumusic');
    const initialMusic = menuRequests().length;
    await f.activate(19306);
    await f.activate(23310);
    await f.activate(20239);
    await f.activate(37628);
    await f.activate(21657);
    await f.activate(19467);
    expect(f.audio.played.mock.calls).toEqual([['comp1'], ['comp2'], ['comp3'], ['comp2'], ['comp1'], ['comp1']]);
    await f.activate(3738);
    await f.activate(4129);
    await f.activate(5525);
    await f.activate(3069);
    await f.activate(7973);
    expect(f.audio.played).toHaveBeenCalledTimes(6);
    expect(menuRequests()).toHaveLength(initialMusic);
    const stops = (f.audio.sound.stopAll as ReturnType<typeof vi.fn>).mock.calls.length;
    await f.activate(2766);
    expect(f.audio.sound.stopAll).toHaveBeenCalledTimes(stops + 1);
    expect(f.audio.played).not.toHaveBeenCalledWith('comm1');
    expect(menuRequests()).toHaveLength(initialMusic + 1);
  });
  it('composes simultaneous toggle ink, retains captions across Keys and reattaches on Options Return', async () => {
    const f = fixture();
    await f.render(async () => {}, false);
    await f.tick(847);
    await f.activate(19467);
    const glyphs = () =>
      f
        .elements()
        .filter(element => element.hasAttribute('data-option-glyph'))
        .map(element => element.getAttribute('data-option-glyph'));
    expect(glyphs()).toEqual(['background']);
    await f.activate(3738);
    await f.activate(4129, 'Enter');
    await f.activate(5525, ' ');
    expect(glyphs()).toEqual(['cursor', 'quality']);
    expect(f.options.getSnapshot()).toMatchObject({
      backgroundVisible: false,
      cursorAttached: false,
      quality: 'medium',
    });
    await f.activate(3069);
    await f.activate(7973);
    expect(glyphs()).toEqual(['cursor', 'quality']);
    const sound = f.elements().find(element => element.getAttribute('aria-label') === 'Browser sound')!;
    expect(sound.parentNode?.nodeName).toBe('main');
    expect(sound.textContent).toContain('Mute browser sound');
    expect(
      f
        .elements()
        .find(element => element.getAttribute('data-source-control') === '4625')
        ?.getAttribute('aria-disabled')
    ).toBe('true');
    await f.activate(2766);
    expect(f.options.getSnapshot()).toMatchObject({
      backgroundVisible: false,
      cursorCaption: 'X',
      cursorAttached: true,
    });
  });

  it('draws all eight combinations using the original independent receivers', async () => {
    const f = fixture();
    await f.render(async () => {}, false);
    await f.tick(847);
    await f.activate(19467);
    for (const [background, cursor, quality] of [
      ['', '', ''],
      ['X', '', ''],
      ['X', 'X', ''],
      ['', 'X', ''],
      ['', 'X', 'X'],
      ['X', 'X', 'X'],
      ['X', '', 'X'],
      ['', '', 'X'],
    ]) {
      // The order walks adjacent combinations, exercising composition rather
      // than replacing one whole Options plane with a single-toggle fixture.
      const expected = { background, cursor, quality };
      for (const [option, offset] of [
        ['background', 3738],
        ['cursor', 4129],
        ['quality', 5525],
      ] as const) {
        const element = f.elements().find(element => element.getAttribute('data-source-control') === String(offset))!;
        if ((element.getAttribute('aria-pressed') === 'true') !== (expected[option] === 'X')) await f.activate(offset);
      }
      expect(
        f
          .elements()
          .filter(element => element.hasAttribute('data-option-glyph'))
          .map(element => element.getAttribute('data-option-glyph'))
      ).toEqual(Object.keys(expected).filter(key => expected[key as keyof typeof expected] === 'X'));
    }
  });
  it('initialises a ready return on loading without rendering a download indicator', async () => {
    const f = fixture();
    await f.render(async () => {}, false);
    const markup = f.snapshots[0]!;
    expect(markup).toContain('data-startup-phase="loading"');
    expect(markup).not.toContain('bm1-startup-preloader');
    expect(markup).toContain('Ship/Station Data');
  });

  it('waits on the launch screen without a display loop when sound awaits input, then starts on Engage', async () => {
    const f = fixture();
    vi.mocked(f.audio.sound.soundAwaitsInput).mockResolvedValue(true);
    const prepare = vi.fn(async () => {});
    await f.render(prepare);
    expect(f.stage().getAttribute('data-startup-phase')).toBe('launch');
    expect(f.elements().some(element => element.getAttribute('aria-label') === 'Engage')).toBe(true);
    expect(f.frames.size).toBe(0);
    expect(prepare).not.toHaveBeenCalled();
    await f.activate(ENGAGE);
    expect(f.stage().getAttribute('data-startup-phase')).toBe('intro');
    expect(f.frames.size).toBe(1);
    expect(prepare).toHaveBeenCalledOnce();
  });

  it('starts from the launch screen on Enter or Space anywhere, ignoring other keys and held repeats', async () => {
    const f = fixture();
    vi.mocked(f.audio.sound.soundAwaitsInput).mockResolvedValue(true);
    await f.render(async () => {});
    expect(await f.press('a')).toBe(false);
    expect(f.stage().getAttribute('data-startup-phase')).toBe('launch');
    expect(await f.press('Enter')).toBe(true);
    expect(f.stage().getAttribute('data-startup-phase')).toBe('intro');
    // The same key, still held, repeats without skipping the intro.
    expect(await f.press('Enter', true)).toBe(false);
    expect(f.stage().getAttribute('data-startup-phase')).toBe('intro');
    expect(await f.press('Enter')).toBe(true);
    expect(f.stage().getAttribute('data-startup-phase')).toBe('title');
  });

  it('pages forward through all twelve tutorial pages and back, silently, with prose for screen readers', async () => {
    const f = fixture();
    await f.render(async () => {}, false);
    await f.tick(847);
    const page = () =>
      f
        .elements()
        .find(element => element.tagName === 'image')
        ?.getAttribute('href')
        ?.match(/instructions\/page-(\d+)\.svg$/)?.[1];
    const controls = () =>
      f
        .elements()
        .filter(element => element.hasAttribute('data-source-control'))
        .map(element => Number(element.getAttribute('data-source-control')))
        .sort((a, b) => a - b);
    const prose = () =>
      f
        .elements()
        .find(element => element.getAttribute('class') === 'bm1-instructions-text')
        ?.textContent?.replace(/\s+/g, ' ');
    await f.activate(19617);
    expect(f.stage().getAttribute('data-entry-route')).toBe('instructions');
    expect(page()).toBe('01');
    expect(controls()).toEqual([633, 759]);
    expect(prose()).toContain('Welcome to the Broken Mirror Tutorial...');
    expect(f.elements().some(element => element.textContent?.includes('not yet available'))).toBe(false);
    for (let target = 2; target <= 12; target += 1) {
      await f.activate(target === 2 ? 633 : 1592, target % 2 === 0 ? 'Enter' : undefined);
      expect(page()).toBe(String(target).padStart(2, '0'));
    }
    expect(controls()).toEqual([1846, 1973]);
    expect(prose()).toContain('Enjoy the game.');
    for (let target = 11; target >= 1; target -= 1) {
      await f.activate(target === 11 ? 1846 : 1182);
      expect(page()).toBe(String(target).padStart(2, '0'));
    }
    expect(controls()).toEqual([633, 759]);
    await f.activate(633);
    await f.activate(1592);
    expect(controls()).toEqual([1182, 1309, 1592]);
    await f.activate(1309);
    expect(f.stage().getAttribute('data-entry-route')).toBe('menu');
    await f.activate(19617);
    expect(page()).toBe('01');
    // The menu button and each source Main Menu play comp1; paging is silent.
    expect(f.audio.played.mock.calls).toEqual([['comp1'], ['comp1'], ['comp1']]);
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
    // The four painted menu controls, then the invisible title control.
    expect(f.elements().filter(element => element.hasAttribute('data-source-control'))).toHaveLength(5);
  });

  it('makes the hidden title control the fifth, keyboard-only stop and replays the intro from it', async () => {
    const f = fixture();
    await f.render(async () => {}, false);
    await f.tick(847);
    const controls = f.elements().filter(element => element.hasAttribute('data-source-control'));
    // Document order is Tab order; the title follows the four menu controls.
    expect(controls.map(element => element.getAttribute('data-source-control'))).toEqual([
      '19306',
      '19467',
      '19617',
      '19781',
      '155',
    ]);
    const title = controls[4]!;
    expect(title.getAttribute('aria-label')).toBe('Broken Mirror title: replay the introduction');
    expect(title.getAttribute('tabindex')).toBe('0');
    // Its hit area ignores the pointer so a click there still reaches Play Saved.
    expect((title.parentNode as Element).getAttribute('class')).toBe('bm1-keyboard-only-control');
    await f.activate(155, 'Enter');
    expect(f.stage().getAttribute('data-startup-phase')).toBe('intro');
    expect(f.audio.sound.setMusic).toHaveBeenLastCalledWith('musicintro');
    // No menu control remains to receive a second activation during the intro.
    expect(f.elements().filter(element => element.hasAttribute('data-source-control'))).toHaveLength(1);
    expect(await f.press('Enter')).toBe(true);
    expect(f.stage().getAttribute('data-startup-phase')).toBe('title');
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
