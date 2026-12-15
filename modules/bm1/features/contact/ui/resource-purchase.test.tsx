/** Inspect authored hit-region dispatch without relying on artwork pixels. */
import { isValidElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ResourcePurchaseResult } from '@engine/features/trade/trade-rules';
import { SourceControl } from '../../../shell/source-control';
import { ContactArtwork } from './contact-artwork';
import { contactContent } from './contact-content';

let hint = { name: '', description: '' };
vi.mock('react', async importOriginal => ({
  ...(await importOriginal<typeof import('react')>()),
  useState: () => [
    hint,
    (next: typeof hint | ((current: typeof hint) => typeof hint)) => {
      hint = typeof next === 'function' ? next(hint) : next;
    },
  ],
}));

type Props = Record<string, unknown> & { children?: unknown };
function descendants(node: unknown): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(descendants);
  if (!isValidElement<Props>(node)) return [];
  return [node, ...descendants(node.props.children)];
}
function render(result?: ResourcePurchaseResult) {
  hint = { name: '', description: '' };
  const onClose = vi.fn();
  const onPurchaseResource = vi.fn(() => result ?? null);
  const tree = ContactArtwork({
    model: {
      raceId: null,
      kind: 'planet',
      id: 'planet',
      plane: contactContent.planes.find(plane => plane.id === 'UI-17')!,
      asset: null,
      texts: {},
    },
    scale: 100,
    offer: null,
    repair: { repairing: false, hull: 1, shields: 1, cost: null, resourceId: null },
    exitRef: null,
    onClose,
    onPurchaseHint: vi.fn(),
    onBeginRepair: vi.fn(),
    onPurchaseCargo: vi.fn(),
    shipOffers: [],
    onPreviewShip: vi.fn(),
    onPurchaseResource,
  });
  const controls = descendants(tree).filter(node => node.type === SourceControl);
  const control = (offset: number) =>
    controls.find(node => (node.props.control as { scriptOffset: number }).scriptOffset === offset)!;
  return { tree, control, onClose, onPurchaseResource };
}

describe('planet purchase hit regions', () => {
  it.each([
    [43275, 'antimatter'],
    [43637, 'deuranium'],
  ] as const)('enables script %i and dispatches %s without closing contact', (offset, resourceId) => {
    const { control, onClose, onPurchaseResource } = render();
    expect(control(offset).props.disabled).toBe(false);
    expect(control(offset).props.label).toBe(`Buy ${resourceId}`);
    (control(offset).props.onActivate as () => void)();
    expect(onPurchaseResource).toHaveBeenCalledWith({ resourceId });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('publishes original rollover text, shows unavailability in itemdesc and clears on rollout', () => {
    const { tree, control } = render({
      resourceId: 'deuranium',
      currencyId: 'latinum',
      quantityUnits: 0,
      amount: 0,
      description: 'There is no deuranium available here.',
    });
    const wrapper = descendants(tree).find(node => node.key === '43549')!;
    (wrapper.props.onPointerEnter as () => void)();
    expect(hint).toEqual({
      name: 'Deuranium - 1 bar per unit',
      description: 'Required to build stations and starships. Sells in packages of 1000 units only.',
    });
    (control(43637).props.onActivate as () => void)();
    expect(hint.description).toBe('There is no deuranium available here.');
    (wrapper.props.onPointerLeave as () => void)();
    expect(hint).toEqual({ name: '', description: '' });
    const antimatter = descendants(tree).find(node => node.key === '43187')!;
    (antimatter.props.onFocus as () => void)();
    expect(hint).toEqual({
      name: '(Anti)Matter - 3 bars per unit',
      description: 'Required for warp travel. Fills your ship to capacity.',
    });
  });
});
