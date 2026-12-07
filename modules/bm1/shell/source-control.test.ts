/** Exercise semantic release handlers with isolated hook cells. Production browser
 * acceptance separately verifies DOM focus and real pointer/keyboard dispatch. */
import { describe, expect, it, vi } from 'vitest';
import { createEntryController } from './entry/entry-controller';
import { isKeyboardVisibleFocus, SourceControl } from './source-control';

vi.mock('react', async importOriginal => ({
  ...(await importOriginal<typeof import('react')>()),
  useState: <T>(value: T) => [value, () => {}],
  useRef: <T>(value: T) => ({ current: value }),
}));

const control = { scriptOffset: 32492, name: 'race1', depth: 27, paths: ['M 0 0 L 1 1 Z'], artwork: null };
const key = (value: string, shiftKey: boolean, repeat = false) => ({
  key: value,
  shiftKey,
  repeat,
  preventDefault: () => {},
});

describe('source control release ownership', () => {
  it.each(['gul', 'dominion', 'borg'] as const)(
    'samples Shift for %s at release for both keyboard activation keys',
    selection => {
      ['Enter', ' '].forEach(activationKey => {
        const entry = createEntryController();
        entry.open('start');
        const props = SourceControl({
          control,
          label: 'Gul',
          onActivate: release => {
            entry.selectRelease({ selection, shiftKey: release.shiftKey });
          },
        }).props;
        props.onKeyDown(key(activationKey, true));
        expect(entry.getSnapshot().selection).toBe('neutral-entry');
        props.onKeyUp(key(activationKey, false));
        expect(entry.getSnapshot().selection).toBe('neutral-entry');
        props.onKeyDown(key(activationKey, false));
        props.onKeyUp(key(activationKey, true));
        expect(entry.getSnapshot().selection).toBe(selection);
      });
    }
  );
  it.each(['onBlur', 'onPointerCancel'])('%s disarms held keyboard activation', cancel => {
    const activate = vi.fn();
    const props = SourceControl({ control, label: 'Gul', onActivate: activate }).props;
    props.onKeyDown(key(' ', true));
    props[cancel]();
    props.onKeyUp(key(' ', true));
    expect(activate).not.toHaveBeenCalled();
    props.onKeyDown(key('Enter', true, true));
    props.onKeyUp(key('Enter', true));
    expect(activate).not.toHaveBeenCalled();
  });
  it('uses pointer click release modifiers and refuses disabled activation', () => {
    const activate = vi.fn();
    const props = SourceControl({ control, label: 'Gul', onActivate: activate }).props;
    props.onPointerDown({ button: 0, shiftKey: true });
    props.onPointerUp();
    props.onClick({ shiftKey: false });
    expect(activate).toHaveBeenCalledWith({ shiftKey: false });
    const disabled = SourceControl({ control, label: 'Gul', onActivate: activate, disabled: true }).props;
    activate.mockClear();
    disabled.onClick({ shiftKey: true });
    disabled.onKeyDown(key('Enter', true));
    disabled.onKeyUp(key('Enter', true));
    expect(activate).not.toHaveBeenCalled();
  });
  it('shows the focus indicator only for keyboard-visible focus', () => {
    // Repair focuses its cancel control by script after a mouse click on the
    // planet panel; that focus is not :focus-visible and must stay unpainted.
    const element = (matches: boolean) => ({ matches: (selector: string) => selector === ':focus-visible' && matches });
    expect(isKeyboardVisibleFocus(element(true) as unknown as Element)).toBe(true);
    expect(isKeyboardVisibleFocus(element(false) as unknown as Element)).toBe(false);
    // A browser that cannot parse the selector keeps the visible indicator.
    const unsupported = {
      matches: () => {
        throw new SyntaxError('unsupported selector');
      },
    };
    expect(isKeyboardVisibleFocus(unsupported as unknown as Element)).toBe(true);
  });
});
