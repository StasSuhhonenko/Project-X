/** React lifecycle checks with an XML host; browser rasterization is checked separately. */
import { DOMImplementation } from '@xmldom/xmldom';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { TerminalPresentationProps } from '@engine/ui/terminal-presentation';
import { PlayerDeathExplosion } from './player-death-explosion';
import { TerminalPresentation } from './terminal-presentation';

const controls = vi.hoisted(() => ({ activate: null as null | (() => void) }));
vi.mock('../source-control', () => ({
  SourceControl: (props: { onActivate: () => void }) => {
    controls.activate = props.onActivate;
    return <g role="button" aria-label="Reincarnate" />;
  },
}));
vi.mock('./terminal-artwork', () => ({
  useTerminalArtwork: () => ({ ready: 'ready', images: new Map(), retry: vi.fn() }),
  TerminalPlane: () => <div data-decoded-plane="true" />,
}));
let root: Root | undefined;
afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = undefined;
  controls.activate = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
function fixture() {
  vi.useFakeTimers();
  const document = new DOMImplementation().createDocument('http://www.w3.org/1999/xhtml', 'main', null);
  const host = document.documentElement;
  const create = document.createElement.bind(document);
  const createNS = document.createElementNS.bind(document);
  const context = {
    clearRect: vi.fn(),
    save: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    scale: vi.fn(),
    drawImage: vi.fn(),
    restore: vi.fn(),
  };
  const properties = () => ({
    getContext: () => context,
    style: {},
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  document.createElement = (tag: string) => Object.assign(create(tag), properties());
  Object.assign(document, {
    createElementNS: (namespace: string | null, tag: string) => Object.assign(createNS(namespace, tag), properties()),
    ...properties(),
  });
  Object.assign(host, properties());
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', { document, HTMLIFrameElement: class {}, setInterval, clearInterval });
  vi.stubGlobal('performance', { now: Date.now });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(host);
  const exit = vi.fn();
  const props = { onReturnToMenu: exit, onRestart: vi.fn(), saveTools: null } as unknown as TerminalPresentationProps;
  return {
    host,
    exit,
    context,
    renderExplosion: async (images: ReadonlyMap<string, HTMLImageElement>) => {
      await act(async () =>
        root!.render(
          <PlayerDeathExplosion
            images={images}
            definitionId={6}
            spatial={{
              x: 300,
              y: 225,
              headingDegrees: 0,
              zoom: 1,
              width: 10,
              height: 10,
              boundsWidth: 10,
              boundsHeight: 10,
            }}
          />
        )
      );
    },
    render: async () => {
      await act(async () => root!.render(<TerminalPresentation {...props} />));
    },
    advance: async (ms: number) => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    },
  };
}
it('starts on Page 5 black, holds at26 and accepts a double release only once before exit41', async () => {
  const f = fixture();
  await f.render();
  expect(f.host.toString()).toContain('data-terminal-frame="1"');
  await f.advance(2100);
  expect(f.host.toString()).toContain('data-terminal-frame="26"');
  expect(vi.getTimerCount()).toBe(0);
  const activate = controls.activate!;
  await act(async () => {
    activate();
    activate();
  });
  expect(f.host.toString()).toContain('data-terminal-frame="28"');
  await f.advance(900);
  expect(f.exit).not.toHaveBeenCalled();
  await f.advance(200);
  expect(f.host.toString()).toContain('data-terminal-frame="41"');
  expect(f.exit).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
it.each([false, true])('cancels the display clock when unmounted during a fade (exit=%s)', async exiting => {
  const f = fixture();
  await f.render();
  if (exiting) {
    await f.advance(2100);
    await act(async () => controls.activate!());
  }
  await f.advance(500);
  expect(vi.getTimerCount()).toBe(1);
  await act(async () => root!.unmount());
  root = undefined;
  expect(vi.getTimerCount()).toBe(0);
  await f.advance(3000);
  expect(f.exit).not.toHaveBeenCalled();
});

it('paints all six decoded explosion frames before the scene hold expires', async () => {
  const f = fixture();
  const images = new Map(
    Array.from({ length: 6 }, (_, index) => [
      `terminal-death-${index + 21}.svg`,
      { frame: index + 21 } as unknown as HTMLImageElement,
    ])
  );
  await f.renderExplosion(images);
  // Separate commits verify that React paints every source pose.
  for (const frame of [22, 23, 24, 25, 26]) {
    await f.advance(77);
    expect(f.host.toString()).toContain(`data-player-death-frame="${frame}"`);
  }
  expect(f.context.drawImage.mock.calls.map(call => (call[0] as unknown as { frame: number }).frame)).toEqual([
    21, 22, 23, 24, 25, 26,
  ]);
  expect(f.host.toString()).toContain('data-player-death-frame="26"');
});
