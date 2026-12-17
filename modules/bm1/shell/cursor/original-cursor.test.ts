import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOriginalCursor, originalCursorGeometry } from './original-cursor';

afterEach(() => vi.unstubAllGlobals());

describe('original mouse cursor', () => {
  it('projects the post-scale registration point and caps large cursors proportionally', () => {
    expect(originalCursorGeometry(1)).toEqual({ width: 22, height: 27, hotspotX: 3, hotspotY: 1 });
    expect(originalCursorGeometry(2)).toEqual({ width: 44, height: 54, hotspotX: 7, hotspotY: 3 });
    expect(originalCursorGeometry(0.5)).toEqual({ width: 11, height: 14, hotspotX: 2, hotspotY: 1 });
    expect(originalCursorGeometry(100)).toEqual({ width: 104, height: 128, hotspotX: 16, hotspotY: 7 });
    [NaN, Infinity, 0, -1].forEach(value => expect(() => originalCursorGeometry(value)).toThrow());
  });

  it('activates once across scenes, rebuilds on stage resize and tears down its page resources', () => {
    const draw = vi.fn();
    const remove = vi.fn();
    const style = { textContent: '', remove };
    let stageWidth = 600;
    let stage = { isConnected: true, getBoundingClientRect: () => ({ width: stageWidth }) };
    const querySelector = vi.fn(() => stage);
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: draw }),
      toDataURL: () => 'data:image/png;base64,abc',
    };
    const listeners = new Map<string, () => void>();
    const resizeDisconnect = vi.fn();
    const mutationDisconnect = vi.fn();
    const observe = vi.fn();
    let resizeCallback = () => {};
    let mutationCallback = () => {};
    let image: { onload: (() => void) | null; onerror: (() => void) | null; src: string };
    vi.stubGlobal(
      'Image',
      class {
        onload = null;
        onerror = null;
        src = '';
        constructor() {
          image = this;
        }
      }
    );
    vi.stubGlobal('document', {
      head: { append: vi.fn() },
      body: {},
      querySelector,
      createElement: (tag: string) => (tag === 'style' ? style : canvas),
    });
    vi.stubGlobal('window', {
      innerWidth: 1920,
      innerHeight: 1080,
      addEventListener: (key: string, value: () => void) => listeners.set(key, value),
      removeEventListener: (key: string) => listeners.delete(key),
    });
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resizeCallback = callback;
        }
        observe = observe;
        disconnect = resizeDisconnect;
      }
    );
    vi.stubGlobal(
      'MutationObserver',
      class {
        constructor(callback: () => void) {
          mutationCallback = callback;
        }
        observe = vi.fn();
        disconnect = mutationDisconnect;
      }
    );
    const cursor = createOriginalCursor();
    const { dispose } = cursor;
    try {
      cursor.setEnabled(true);
      expect(image!.src).toBe('/game/assets/ui/cursor/original-arrow.png');
      expect(style.textContent).toBe('');
      cursor.setEnabled(false);
      image!.onload!();
      expect(style.textContent).toBe('');
      expect(draw).not.toHaveBeenCalled();
      cursor.setEnabled(true);
      expect(style.textContent).toContain('3 1, auto !important');
      expect(style.textContent).toContain('@media (any-hover: hover)');
      expect(style.textContent).toContain('.bm1-game-stage, .bm1-game-stage *');
      expect(style.textContent).toContain('.bm1-stage-frame, .bm1-stage-frame *');
      expect(style.textContent).toContain('.bm1-terminal-stage-shell, .bm1-terminal-stage-shell *');
      expect(style.textContent).not.toMatch(/html|body/);
      expect(observe).toHaveBeenCalledWith(stage);
      expect(draw).toHaveBeenCalledTimes(1);
      mutationCallback();
      mutationCallback();
      expect(querySelector).toHaveBeenCalledTimes(1);
      resizeCallback();
      expect(draw).toHaveBeenCalledTimes(1);
      stageWidth = 1200;
      resizeCallback();
      expect(style.textContent).toContain('7 3, auto !important');
      expect(canvas.height).toBe(54);
      // Death replaces the large gameplay stage with the terminal's 600px shell.
      stage.isConnected = false;
      stage = { isConnected: true, getBoundingClientRect: () => ({ width: 600 }) };
      mutationCallback();
      expect(querySelector).toHaveBeenLastCalledWith('.bm1-game-stage, .bm1-stage-frame, .bm1-terminal-stage-shell');
      expect(observe).toHaveBeenLastCalledWith(stage);
      expect(canvas.width).toBe(22);
      expect(canvas.height).toBe(27);
      expect(style.textContent).toContain('3 1, auto !important');
      mutationCallback();
      expect(querySelector).toHaveBeenCalledTimes(2);
      cursor.setEnabled(false);
      expect(style.textContent).toBe('');
      stageWidth = 1200;
      resizeCallback();
      expect(style.textContent).toBe('');
      cursor.setEnabled(true);
      expect(style.textContent).toContain('3 1, auto !important');
      image!.onerror!();
      expect(style.textContent).toBe('');
    } finally {
      dispose();
      dispose();
    }
    expect(remove).toHaveBeenCalledTimes(1);
    expect(mutationDisconnect).toHaveBeenCalledTimes(1);
    expect(resizeDisconnect).toHaveBeenCalled();
    expect(listeners.size).toBe(0);
    expect(image!.onload).toBeNull();
  });
});
