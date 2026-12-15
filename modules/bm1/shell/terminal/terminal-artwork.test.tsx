/** Deterministic decoded-image dependencies: no browser Image global is needed. */
import { DOMImplementation } from '@xmldom/xmldom';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createArtworkStore } from '../artwork/artwork-store';
import { explosionFiles, terminalPaintFiles, useTerminalArtwork } from './terminal-artwork';
import { terminalAsset } from './terminal-content';

it('reveals explosion-ready gameplay despite failed terminal artwork, then retries the terminal without a second decode set', async () => {
  const document = new DOMImplementation().createDocument('http://www.w3.org/1999/xhtml', 'main', null);
  const host = document.documentElement;
  const create = document.createElement.bind(document);
  const props = () => ({ style: {}, addEventListener() {}, removeEventListener() {} });
  document.createElement = (tag: string) => Object.assign(create(tag), props());
  Object.assign(document, props());
  Object.assign(host, props());
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', { document, HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let blocked = true;
  let created = 0;
  const store = createArtworkStore({
    createImage: () => {
      created++;
      const image = {
        src: '',
        decode: async () => {
          if (blocked && image.src.endsWith('reincarnation-frame-26.svg')) throw new Error('terminal unavailable');
        },
      };
      return image;
    },
  });
  const failed = store.acquire(terminalPaintFiles.map(terminalAsset));
  await expect(failed.ready).rejects.toThrow('terminal unavailable');
  let view!: ReturnType<typeof useTerminalArtwork>;
  function Probe({ files }: { readonly files: readonly string[] }) {
    view = useTerminalArtwork(files, store);
    return <div data-gameplay-revealed={view.ready === 'ready'} />;
  }
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Probe files={explosionFiles} />));
    expect(view.ready).toBe('ready');
    expect(host.toString()).toContain('data-gameplay-revealed="true"');
    expect(view.images?.size).toBe(6);
    expect(terminalPaintFiles).toEqual(['terminal-page-26.svg', 'terminal-control.svg']);
    await act(async () => root.render(<Probe files={terminalPaintFiles} />));
    expect(view.ready).toBe('failed');
    blocked = false;
    await act(async () => view.retry());
    expect(view.ready).toBe('ready');
    expect(view.images?.size).toBe(2);
    const before = created;
    const shared = store.acquire(terminalPaintFiles.map(terminalAsset));
    await shared.ready;
    expect(created).toBe(before);
    expect(store.decodedImage(terminalAsset('terminal-page-26.svg'))).toBe(view.images?.get('terminal-page-26.svg'));
    shared.release();
  } finally {
    await act(async () => root.unmount());
    failed.release();
    store.dispose();
    vi.unstubAllGlobals();
  }
});
