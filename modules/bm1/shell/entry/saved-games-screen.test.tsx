/** Play Saved maps the twelve UI-05 slot controls, Play Saved and Return to the
 * host's slot operations. The component is evaluated as a function with a
 * minimal state cell, then its element tree is inspected and its handlers
 * called; no browser input or rasterization claim is made here. */
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SaveSlotsControls, SaveSlotView } from '@engine/ui/save-slots-view';
import { entryPlane } from './entry-content';
import { savedGamesControlOffsets, SavedGamesScreen, savedGamesUseBrowserText } from './saved-games-screen';

const cell = vi.hoisted(() => ({ value: '' as unknown, set: (next: unknown) => void next }));
vi.mock('react', async importOriginal => ({
  ...(await importOriginal<typeof import('react')>()),
  useState: (initial: unknown) => {
    cell.value ??= initial;
    return [cell.value, (next: unknown) => (cell.value = next)];
  },
}));

const plane = entryPlane('UI-05:empty-slots');
const SELECT = [11715, 13758, 17244, 17630, 18016, 18402];
const DELETE = [12786, 14144, 14764, 15384, 16004, 16624];

type Props = {
  readonly children?: ReactNode;
  readonly control?: { readonly scriptOffset: number };
  readonly label?: string;
  readonly disabled?: boolean;
  readonly selected?: boolean;
  readonly onActivate?: (release: { readonly shiftKey: boolean }) => void;
  readonly onPointerEnter?: () => void;
  readonly onPointerLeave?: () => void;
  readonly onFocus?: () => void;
};

/** Every element in a tree, expanding only host fragments and plain children. */
function elements(node: ReactNode): ReactElement<Props>[] {
  return Children.toArray(node).flatMap(child =>
    isValidElement<Props>(child) ? [child, ...elements(child.props.children)] : []
  );
}

function slot(number: number, state: SaveSlotView['state'], caption: string | null = null): SaveSlotView {
  return { id: `gameslot${number}`, number, state, caption };
}

function controls(overrides: Partial<SaveSlotsControls['view']> = {}): SaveSlotsControls {
  return {
    view: {
      slots: [
        slot(1, 'saved', 'Kirk,Enterprise,Federation'),
        slot(2, 'empty'),
        slot(3, 'unreadable'),
        slot(4, 'empty'),
        slot(5, 'empty'),
        slot(6, 'empty'),
      ],
      selectedSlotId: null,
      currentSlotId: null,
      busy: false,
      feedback: null,
      warning: null,
      startRefusal: null,
      canSave: false,
      ...overrides,
    },
    refresh: vi.fn(),
    select: vi.fn(),
    play: vi.fn(),
    remove: vi.fn(),
    abandonStart: vi.fn(),
  };
}

function render(slots: SaveSlotsControls | undefined) {
  const onPlay = vi.fn();
  const onReturn = vi.fn();
  const tree = SavedGamesScreen({ controls: plane.controls, slots, onPlay, onReturn });
  const all = elements(tree);
  const control = (offset: number) => all.find(element => element.props.control?.scriptOffset === offset)!;
  return { tree, all, control, onPlay, onReturn };
}

beforeEach(() => {
  cell.value = undefined;
});

describe('Play Saved screen', () => {
  it('drives every reviewed control of the slot plane', () => {
    expect(new Set(savedGamesControlOffsets)).toEqual(new Set(plane.controls.map(control => control.scriptOffset)));
    const { control } = render(controls());
    [...SELECT, ...DELETE, 12218, 12398].forEach(offset => expect(control(offset)).toBeDefined());
  });

  it('selects through the host for any slot; the host ignores empty ones', () => {
    const slots = controls();
    const { control } = render(slots);
    control(SELECT[0]!).props.onActivate!({ shiftKey: false });
    control(SELECT[1]!).props.onActivate!({ shiftKey: false });
    expect(slots.select).toHaveBeenNthCalledWith(1, 'gameslot1');
    expect(slots.select).toHaveBeenNthCalledWith(2, 'gameslot2');
    expect(control(SELECT[0]!).props.label).toBe('Select saved game 1: Kirk,Enterprise,Federation');
    expect(control(SELECT[2]!).props.label).toBe('Select saved game 3: Unreadable save');
  });

  it('deletes only with Shift held, without confirmation', () => {
    const slots = controls();
    const { control } = render(slots);
    control(DELETE[0]!).props.onActivate!({ shiftKey: false });
    expect(slots.remove).not.toHaveBeenCalled();
    control(DELETE[0]!).props.onActivate!({ shiftKey: true });
    expect(slots.remove).toHaveBeenCalledWith('gameslot1');
  });

  it('keeps Play Saved disabled until an occupied slot is selected', () => {
    const idle = render(controls());
    expect(idle.control(12218).props.disabled).toBe(true);
    idle.control(12218).props.onActivate!({ shiftKey: false });
    expect(idle.onPlay).not.toHaveBeenCalled();

    const selected = render(controls({ selectedSlotId: 'gameslot1' }));
    expect(selected.control(12218).props.disabled).toBe(false);
    expect(selected.control(SELECT[0]!).props.selected).toBe(true);
    selected.control(12218).props.onActivate!({ shiftKey: false });
    expect(selected.onPlay).toHaveBeenCalledOnce();

    const busy = render(controls({ selectedSlotId: 'gameslot1', busy: true }));
    expect(busy.control(12218).props.disabled).toBe(true);
  });

  it('returns to the menu', () => {
    const { control, onReturn } = render(controls());
    control(12398).props.onActivate!({ shiftKey: false });
    expect(onReturn).toHaveBeenCalledOnce();
  });

  it('draws captions over occupied fields only and leaves the plane\'s "Empty" ink elsewhere', () => {
    const html = renderToStaticMarkup(<>{render(controls()).tree}</>);
    expect(html).toContain('data-save-caption="gameslot1"');
    expect(html).toContain('data-hud-text="Kirk,Enterprise,Federation"');
    expect(html).toContain('data-save-caption="gameslot3"');
    expect(html).toContain('data-hud-text="Unreadable save"');
    expect(html).not.toContain('data-save-caption="gameslot2"');
  });

  it('writes the selected game into the Loaded field, as the original select did', () => {
    const none = renderToStaticMarkup(<>{render(controls()).tree}</>);
    expect(none).not.toContain('data-hud-field="loaded"');
    const html = renderToStaticMarkup(<>{render(controls({ selectedSlotId: 'gameslot1' })).tree}</>);
    expect(html).toMatch(
      /data-hud-field="loaded"[^>]*data-hud-text="Kirk,Enterprise,Federation"|data-hud-text="Kirk,Enterprise,Federation"[^>]*data-hud-field="loaded"/
    );
  });

  it('shows the source rollover text in the info field', () => {
    const first = render(controls());
    // Expand each rollover wrapper to the group that carries its handlers.
    const rollovers = first.all
      .filter(element => typeof element.type === 'function' && 'text' in element.props)
      .map(element => (element.type as (props: Props) => ReactElement<Props>)(element.props));
    expect(rollovers).toHaveLength(12);
    rollovers[0]!.props.onPointerEnter!();
    expect(cell.value).toBe("Click to load this game...then click 'Play Saved' to play it.");
    rollovers[6]!.props.onFocus!();
    expect(cell.value).toBe('Hold Shift and Click to delete this game...');
    const html = renderToStaticMarkup(<>{render(controls()).tree}</>);
    expect(html).toContain('data-hud-field="infotext"');
    rollovers[6]!.props.onPointerLeave!();
    expect(cell.value).toBe('');
  });

  it('falls back to browser text for captions outside the embedded font', () => {
    const slots = controls({ slots: [slot(1, 'saved', 'Ψ,Ship,Gov')] });
    expect(savedGamesUseBrowserText(slots)).toBe(true);
    expect(savedGamesUseBrowserText(controls())).toBe(false);
    const html = renderToStaticMarkup(<>{render(slots).tree}</>);
    expect(html).toContain('font-family="Arial, sans-serif"');
  });

  it('makes slot controls unavailable when the host offers no slots', () => {
    const { control } = render(undefined);
    [...SELECT, ...DELETE, 12218].forEach(offset => expect(control(offset).props.disabled).toBe(true));
    expect(control(12398).props.disabled).toBeFalsy();
  });
});
