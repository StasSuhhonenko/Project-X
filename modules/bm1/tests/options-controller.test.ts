import { describe, expect, it, vi } from 'vitest';
import { createOptionsController, type Option } from '../shell/options/options-controller';
import { selectOptionsView } from '../shell/options/options-view';

describe('session display options', () => {
  it('starts with source captions and attaches the arrow only at a source reset', () => {
    const options = createOptionsController();
    expect(selectOptionsView(options.getSnapshot())).toEqual({ background: 'X', cursor: '', quality: '' });
    expect(options.getSnapshot()).toMatchObject({ backgroundVisible: true, cursorAttached: false, quality: 'high' });
    options.sourceCursorAttached();
    expect(options.getSnapshot().cursorAttached).toBe(true);
  });

  it('preserves the background side effect without synchronising its caption', () => {
    const options = createOptionsController();
    options.toggle('background');
    options.toggle('cursor');
    expect(options.getSnapshot()).toMatchObject({
      backgroundVisible: false,
      cursorCaption: 'X',
      cursorAttached: false,
    });
    options.toggle('cursor');
    expect(options.getSnapshot()).toMatchObject({
      backgroundVisible: true,
      backgroundCaption: '',
      cursorCaption: '',
      cursorAttached: true,
    });
    options.toggle('background');
    expect(options.getSnapshot()).toMatchObject({ backgroundVisible: true, backgroundCaption: 'X' });
  });

  it('source reset undoes cursor off without changing captions or background', () => {
    const options = createOptionsController();
    options.toggle('background');
    options.toggle('cursor');
    options.sourceCursorAttached();
    expect(options.getSnapshot()).toMatchObject({
      cursorAttached: true,
      cursorCaption: 'X',
      backgroundCaption: '',
      backgroundVisible: false,
    });
    options.toggle('cursor');
    expect(options.getSnapshot()).toMatchObject({ cursorCaption: '', backgroundVisible: true });
  });

  it('quality alternates High/blank and Medium/X', () => {
    const options = createOptionsController();
    options.toggle('quality');
    expect(options.getSnapshot().quality).toBe('medium');
    expect(selectOptionsView(options.getSnapshot()).quality).toBe('X');
    options.toggle('quality');
    expect(options.getSnapshot().quality).toBe('high');
    expect(selectOptionsView(options.getSnapshot()).quality).toBe('');
  });

  it('isolates clients, rejects unknown operations atomically and releases subscriptions', () => {
    const options = createOptionsController();
    const untouched = createOptionsController();
    const initial = options.getSnapshot();
    expect(() => options.toggle('invalid' as Option)).toThrow('Unknown display option');
    expect(options.getSnapshot()).toBe(initial);
    const listener = vi.fn();
    const release = options.subscribe(listener);
    options.toggle('background');
    expect(listener).toHaveBeenCalledOnce();
    expect(untouched.getSnapshot()).toEqual(initial);
    release();
    options.toggle('background');
    expect(listener).toHaveBeenCalledOnce();
  });
});
