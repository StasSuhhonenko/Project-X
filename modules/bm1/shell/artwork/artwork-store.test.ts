/** Ownership, readiness and failure behaviour of the single artwork owner. */
import { describe, expect, it, vi } from 'vitest';
import { createArtworkStore } from './artwork-store';

/** Images whose decode outcome each test controls explicitly. */
function fixture() {
  const images: Array<{ image: { src: string }; resolve: () => void; reject: () => void }> = [];
  const tasks: Array<() => void> = [];
  const store = createArtworkStore({
    createImage: () => {
      let resolve!: () => void;
      let reject!: () => void;
      const pending = new Promise<void>((done, fail) => {
        resolve = done;
        reject = () => fail(new Error('decode failed'));
      });
      const image = { src: '', decode: () => pending };
      images.push({ image, resolve, reject });
      return image;
    },
    schedule: task => {
      tasks.push(task);
    },
  });
  const flushEvictions = () => tasks.splice(0).forEach(task => task());
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));
  return { store, images, flushEvictions, settle };
}

describe('artwork store', () => {
  it('decodes each URL once across overlapping leases and becomes ready synchronously afterwards', async () => {
    const { store, images, settle } = fixture();
    const first = store.acquire(['a.svg', 'b.svg']);
    const second = store.acquire(['b.svg', 'c.svg', 'b.svg']);
    await settle();
    expect(images.map(entry => entry.image.src)).toEqual(['a.svg', 'b.svg', 'c.svg']);
    expect(store.readiness(['a.svg', 'b.svg'])).toBe('loading');
    images.forEach(entry => entry.resolve());
    await first.ready;
    await second.ready;
    expect(store.readiness(['a.svg', 'b.svg', 'c.svg'])).toBe('ready');
    // A later consumer of a prepared set needs no new decode at all.
    store.acquire(['a.svg', 'c.svg']);
    expect(store.readiness(['a.svg', 'c.svg'])).toBe('ready');
    expect(images).toHaveLength(3);
  });

  it('keeps images through a release/re-acquire in the same turn and evicts only after the last release', async () => {
    const { store, images, flushEvictions, settle } = fixture();
    const lease = store.acquire(['a.svg']);
    await settle();
    images[0]!.resolve();
    await lease.ready;
    // StrictMode replay or a keyed remount: release, then acquire again.
    lease.release();
    const remount = store.acquire(['a.svg']);
    flushEvictions();
    expect(store.readiness(['a.svg'])).toBe('ready');
    expect(images[0]!.image.src).toBe('a.svg');
    remount.release();
    remount.release();
    flushEvictions();
    expect(store.readiness(['a.svg'])).toBe('loading');
    expect(images[0]!.image.src).toBe('');
  });

  it('reports failure to consumers and retries with a fresh image, ignoring the stale outcome', async () => {
    const { store, images, settle } = fixture();
    const listener = vi.fn();
    store.subscribe(listener);
    const lease = store.acquire(['a.svg', 'b.svg']);
    await settle();
    images[0]!.reject();
    images[1]!.resolve();
    await expect(lease.ready).rejects.toThrow('decode failed');
    await settle();
    expect(store.readiness(['a.svg', 'b.svg'])).toBe('failed');
    expect(store.readiness(['b.svg'])).toBe('ready');
    store.retry(['a.svg', 'b.svg']);
    await settle();
    expect(images).toHaveLength(3);
    expect(images[2]!.image.src).toBe('a.svg');
    expect(store.readiness(['a.svg'])).toBe('loading');
    images[2]!.resolve();
    await settle();
    expect(store.readiness(['a.svg', 'b.svg'])).toBe('ready');
    expect(listener).toHaveBeenCalled();
  });

  it('gives a remounted consumer a fresh attempt for a failure nobody still holds', async () => {
    const { store, images, settle } = fixture();
    const first = store.acquire(['a.svg']);
    await settle();
    images[0]!.reject();
    await expect(first.ready).rejects.toThrow();
    await settle();
    // A retried scene releases and re-acquires within one commit.
    first.release();
    // Before the remount acquires, the unheld failure is not reported.
    expect(store.readiness(['a.svg'])).toBe('loading');
    const remount = store.acquire(['a.svg']);
    await settle();
    expect(images).toHaveLength(2);
    expect(store.readiness(['a.svg'])).toBe('loading');
    images[1]!.resolve();
    await remount.ready;
    expect(store.readiness(['a.svg'])).toBe('ready');
  });

  it('ignores completions after disposal and refuses new leases', async () => {
    const { store, images, settle } = fixture();
    store.acquire(['a.svg']);
    await settle();
    store.dispose();
    images[0]!.resolve();
    await settle();
    expect(images[0]!.image.src).toBe('');
    expect(store.readiness(['a.svg'])).toBe('loading');
    await expect(store.acquire(['a.svg']).ready).rejects.toThrow('disposed');
  });
});
