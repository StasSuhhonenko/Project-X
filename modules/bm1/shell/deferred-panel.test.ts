/** Deferred panel display and loader handles. These rules decide whether
 * opening a contact can show the full-stage loading surface. */
import { describe, expect, it, vi } from 'vitest';
import { selectPanelDisplay } from './deferred-panel';
import { createPanelLoader } from './panel-loaders';

const base = {
  active: true,
  loaded: true,
  artwork: 'ready',
  loadFailed: false,
  shownBefore: false,
  indicatorDue: false,
} as const;

describe('selectPanelDisplay', () => {
  it('renders a prepared panel immediately, without any loading surface', () => {
    expect(selectPanelDisplay(base)).toBe('panel');
  });

  it('keeps a prepared panel mounted while a newly selected portrait decodes', () => {
    expect(selectPanelDisplay({ ...base, artwork: 'loading', shownBefore: true })).toBe('panel');
    expect(selectPanelDisplay({ ...base, artwork: 'loading', shownBefore: true, indicatorDue: true })).toBe('panel');
  });

  it('falls back to an invisible surface, then loading, for an unexpected preparation', () => {
    expect(selectPanelDisplay({ ...base, loaded: false, artwork: 'loading' })).toBe('pending');
    expect(selectPanelDisplay({ ...base, artwork: 'loading' })).toBe('pending');
    expect(selectPanelDisplay({ ...base, artwork: 'loading', indicatorDue: true })).toBe('loading');
  });

  it('surfaces failures only for an active request, even after a prior success', () => {
    expect(selectPanelDisplay({ ...base, artwork: 'failed', shownBefore: true })).toBe('failed');
    expect(selectPanelDisplay({ ...base, loaded: false, artwork: 'loading', loadFailed: true })).toBe('failed');
    expect(selectPanelDisplay({ ...base, active: false, artwork: 'failed' })).toBe('hidden');
  });

  it('retains a ready controller while inactive and renders nothing before first use', () => {
    expect(selectPanelDisplay({ ...base, active: false })).toBe('panel');
    expect(selectPanelDisplay({ ...base, active: false, loaded: false, artwork: 'loading' })).toBe('hidden');
  });
});

describe('createPanelLoader', () => {
  it('deduplicates the import and exposes the module synchronously once loaded', async () => {
    const importer = vi.fn(async () => ({ id: 'panel' }));
    const loader = createPanelLoader(importer);
    expect(loader.current()).toBeNull();
    const [first, second] = await Promise.all([loader.load(), loader.load()]);
    expect(first).toBe(second);
    expect(loader.current()).toBe(first);
    expect(importer).toHaveBeenCalledOnce();
  });

  it('forgets a failed import so the next request is a fresh attempt', async () => {
    const importer = vi
      .fn<() => Promise<{ id: string }>>()
      .mockRejectedValueOnce(new Error('chunk failed'))
      .mockResolvedValueOnce({ id: 'panel' });
    const loader = createPanelLoader(importer);
    await expect(loader.load()).rejects.toThrow('chunk failed');
    expect(loader.current()).toBeNull();
    await expect(loader.load()).resolves.toEqual({ id: 'panel' });
    expect(importer).toHaveBeenCalledTimes(2);
  });
});
