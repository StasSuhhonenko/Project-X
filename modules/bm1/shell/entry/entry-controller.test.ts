import { describe, expect, it } from 'vitest';
import { createEntryController, entryStartId, entryStartRequest } from './entry-controller';

describe('bounded entry state ownership', () => {
  it('samples Shift only at Gul release and keeps rejected requests and ordinary Minion unchanged', () => {
    const entry = createEntryController();
    expect(entry.selectRelease({ selection: 'gul', shiftKey: true })).toBe(false);
    entry.open('start');
    entry.choose('cardassian');
    const before = entry.getSnapshot();
    [
      { selection: 'gul', shiftKey: false },
      { selection: 'gul' },
      { selection: 'gul', shiftKey: 1 },
      { selection: 'unsupported', shiftKey: true },
      { selection: 'gul', shiftKey: true, extra: true },
      null,
    ].forEach(request => {
      expect(entry.selectRelease(request)).toBe(false);
      expect(entry.getSnapshot()).toBe(before);
    });
    expect(entry.choose('gul')).toBe(false);
    expect(entry.selectRelease({ selection: 'gul', shiftKey: true })).toBe(true);
    entry.preview();
    expect(entry.getSnapshot()).toEqual({ route: 'preview', selection: 'gul', instructionsPage: 1 });
    // Engage consumes only the reviewed selection identity; Shift may be released.
    expect(entryStartRequest(entry.getSnapshot().selection, [{ id: 'cardassian-gul' }])).toBe('cardassian-gul');
    expect(entryStartRequest('gul', [{ id: 'cardassian-minion' }])).toBeNull();
    expect(entry.selectRelease({ selection: 'cardassian', shiftKey: false })).toBe(false);
    entry.return();
    expect(entry.getSnapshot()).toEqual({ route: 'start', selection: 'neutral-entry', instructionsPage: 1 });
    expect(entry.selectRelease({ selection: 'cardassian', shiftKey: false })).toBe(true);
    expect(entryStartId(entry.getSnapshot().selection)).toBe('cardassian-minion');
    entry.open('menu');
    entry.open('start');
    expect(entry.getSnapshot().selection).toBe('neutral-entry');
  });
  it('guards Cardassian preview and Engage against absent content and resets Return without leaking selection', () => {
    const entry = createEntryController();
    expect(entry.choose('cardassian')).toBe(false);
    entry.open('start');
    expect(entry.choose('cardassian')).toBe(true);
    expect(entryStartRequest(entry.getSnapshot().selection, [{ id: 'cardassian-minion' }])).toBe('cardassian-minion');
    expect(entryStartRequest(entry.getSnapshot().selection, [{ id: 'neutral-entry' }])).toBeNull();
    expect(entry.preview()).toBe(true);
    expect(entry.getSnapshot()).toEqual({ route: 'preview', selection: 'cardassian', instructionsPage: 1 });
    expect(entry.choose('earth')).toBe(false);
    expect(createEntryController().getSnapshot().selection).toBe('neutral-entry');
    entry.return();
    expect(entryStartId(entry.getSnapshot().selection)).toBe('neutral-entry');
    entry.choose('cardassian');
    entry.open('menu');
    entry.open('start');
    expect(entry.getSnapshot().selection).toBe('neutral-entry');
  });
  it('guards Romulan preview and Engage against absent content and resets Return without leaking selection', () => {
    const entry = createEntryController();
    expect(entry.choose('romulan')).toBe(false);
    entry.open('start');
    expect(entry.choose('romulan')).toBe(true);
    expect(entryStartRequest(entry.getSnapshot().selection, [{ id: 'romulan-soldier' }])).toBe('romulan-soldier');
    expect(entryStartRequest(entry.getSnapshot().selection, [{ id: 'neutral-entry' }])).toBeNull();
    expect(entry.preview()).toBe(true);
    expect(entry.getSnapshot()).toEqual({ route: 'preview', selection: 'romulan', instructionsPage: 1 });
    expect(entry.choose('earth')).toBe(false);
    expect(createEntryController().getSnapshot().selection).toBe('neutral-entry');
    entry.return();
    expect(entryStartId(entry.getSnapshot().selection)).toBe('neutral-entry');
    entry.choose('romulan');
    entry.open('menu');
    entry.open('start');
    expect(entry.getSnapshot().selection).toBe('neutral-entry');
  });
  it('guards Ferengi preview and Engage against absent content and resets Return without leaking selection', () => {
    const entry = createEntryController();
    expect(entry.choose('ferengi')).toBe(false);
    entry.open('start');
    expect(entry.choose('ferengi')).toBe(true);
    expect(entryStartRequest(entry.getSnapshot().selection, [{ id: 'ferengi-merchant' }])).toBe('ferengi-merchant');
    expect(entryStartRequest(entry.getSnapshot().selection, [{ id: 'neutral-entry' }])).toBeNull();
    expect(entry.preview()).toBe(true);
    expect(entry.getSnapshot()).toEqual({ route: 'preview', selection: 'ferengi', instructionsPage: 1 });
    expect(entry.choose('earth')).toBe(false);
    expect(createEntryController().getSnapshot().selection).toBe('neutral-entry');
    entry.return();
    expect(entryStartId(entry.getSnapshot().selection)).toBe('neutral-entry');
    entry.choose('ferengi');
    entry.open('menu');
    entry.open('start');
    expect(entry.getSnapshot().selection).toBe('neutral-entry');
  });
  it('previews Klingon Warrior without committing and resets Return to the D5 neutral entry', () => {
    const entry = createEntryController();
    entry.open('start');
    expect(entry.choose('klingon')).toBe(true);
    expect(entryStartRequest(entry.getSnapshot().selection, [{ id: 'klingon-warrior' }])).toBe('klingon-warrior');
    expect(entryStartRequest(entry.getSnapshot().selection, [{ id: 'earth-officer' }])).toBeNull();
    expect(entry.preview()).toBe(true);
    expect(entry.getSnapshot()).toEqual({ route: 'preview', selection: 'klingon', instructionsPage: 1 });
    expect(entry.choose('neutral')).toBe(false);
    entry.return();
    expect(entry.getSnapshot()).toEqual({ route: 'start', selection: 'neutral-entry', instructionsPage: 1 });
    entry.choose('klingon');
    entry.open('menu');
    entry.open('start');
    expect(entry.getSnapshot().selection).toBe('neutral-entry');
  });
  it('guards preview, resets source selection on Return, and isolates re-entry', () => {
    const entry = createEntryController();
    expect(entry.choose('earth')).toBe(false);
    entry.open('start');
    expect(entry.preview()).toBe(true);
    expect(entryStartId(entry.getSnapshot().selection)).toBe('neutral-entry');
    entry.return();
    expect(entry.choose('earth')).toBe(true);
    expect(entry.preview()).toBe(true);
    expect(entry.getSnapshot()).toEqual({ route: 'preview', selection: 'earth', instructionsPage: 1 });
    entry.return();
    expect(entry.getSnapshot()).toEqual({ route: 'start', selection: 'neutral-entry', instructionsPage: 1 });
    expect(createEntryController().getSnapshot()).toEqual({
      route: 'menu',
      selection: 'neutral-entry',
      instructionsPage: 1,
    });
  });
  it('distinguishes entry and release requests, returning to source entry defaults', () => {
    const entry = createEntryController();
    expect(entry.preview()).toBe(false);
    entry.open('start');
    expect(entryStartId(entry.getSnapshot().selection)).toBe('neutral-entry');
    entry.choose('neutral');
    expect(entryStartId(entry.getSnapshot().selection)).toBe('neutral-humanoid');
    entry.preview();
    expect(entry.choose('vulcan')).toBe(false);
    entry.return();
    expect(entry.getSnapshot()).toEqual({ route: 'start', selection: 'neutral-entry', instructionsPage: 1 });
    entry.choose('vulcan');
    entry.open('menu');
    entry.open('start');
    expect(entryStartId(entry.getSnapshot().selection)).toBe('neutral-entry');
    expect(entry.choose('unknown' as never)).toBe(false);
    expect(entry.getSnapshot().selection).toBe('neutral-entry');
  });
  it('refuses absent start definitions without substituting a different neutral resource path', () => {
    const starts = [{ id: 'neutral-entry' }, { id: 'earth-officer' }, { id: 'vulcan-explorer' }];
    expect(entryStartRequest('neutral-entry', starts)).toBe('neutral-entry');
    expect(entryStartRequest('neutral', starts)).toBeNull();
    expect(entryStartRequest('earth', starts)).toBe('earth-officer');
    expect(entryStartRequest('vulcan', starts)).toBe('vulcan-explorer');
    expect(entryStartRequest('neutral-entry', [{ id: 'neutral-humanoid' }])).toBeNull();
    expect(() => entryStartRequest('unknown' as never, starts)).toThrow();
  });
  it('retains focus-independent route ownership and validated immutable views', () => {
    const entry = createEntryController();
    let notifications = 0;
    const dispose = entry.subscribe(() => {
      notifications += 1;
    });
    entry.open('options');
    entry.open('keys');
    entry.return();
    expect(entry.getSnapshot().route).toBe('options');
    expect(Object.isFrozen(entry.getSnapshot())).toBe(true);
    // External bad route/selection values cannot partially replace the view.
    expect(() => entry.open('preview' as never)).toThrow();
    expect(entry.getSnapshot().route).toBe('options');
    dispose();
    entry.return();
    expect(notifications).toBe(3);
  });
});
