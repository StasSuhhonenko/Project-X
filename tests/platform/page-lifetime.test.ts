import { expect, it, vi } from 'vitest';
import { disposeOnPageExit } from '../../src/platform/browser/page-lifetime';

it('keeps the game through cached navigations and disposes once on final exit', () => {
  const target = new EventTarget();
  const dispose = vi.fn();
  disposeOnPageExit(target as Window, dispose);
  const hide = (persisted: boolean) => target.dispatchEvent(Object.assign(new Event('pagehide'), { persisted }));
  hide(true);
  hide(true);
  expect(dispose).not.toHaveBeenCalled();
  hide(false);
  hide(false);
  expect(dispose).toHaveBeenCalledOnce();
});
