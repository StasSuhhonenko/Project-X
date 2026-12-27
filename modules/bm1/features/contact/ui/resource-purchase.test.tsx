/** Inspect authored hit-region dispatch without relying on artwork pixels. */
import { isValidElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ResourcePurchaseResult } from '@engine/features/trade/trade-rules';
import { SourceControl } from '../../../shell/source-control';
import { ContactArtwork, PlanetServiceKeys } from './contact-artwork';
import { contactContent } from './contact-content';
import type { PlanetService } from './contact-keys';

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
function render(result?: ResourcePurchaseResult, repair = { repairing: false, cost: null as number | null }) {
  hint = { name: '', description: '' };
  const onClose = vi.fn();
  const onBeginRepair = vi.fn();
  const onPurchaseResource = vi.fn(() => result ?? null);
  const tree = ContactArtwork({
    keyboardEnabled: true,
    model: {
      raceId: null,
      kind: 'planet',
      id: 'planet',
      hostility: 'none',
      plane: contactContent.planes.find(plane => plane.id === 'UI-17')!,
      asset: null,
      texts: {},
    },
    scale: 100,
    offer: null,
    repair: { hull: 1, shields: 1, resourceId: null, ...repair },
    exitRef: null,
    onClose,
    onPurchaseHint: vi.fn(),
    onBeginRepair,
    onPurchaseCargo: vi.fn(),
    shipOffers: [],
    onPreviewShip: vi.fn(),
    onPurchaseResource,
  });
  const controls = descendants(tree).filter(node => node.type === SourceControl);
  const control = (offset: number) =>
    controls.find(node => (node.props.control as { scriptOffset: number }).scriptOffset === offset)!;
  const keys = descendants(tree).find(node => node.type === PlanetServiceKeys)!;
  const press = (service: PlanetService) => (keys.props.onService as (service: PlanetService) => void)(service);
  return { tree, control, onClose, onPurchaseResource, onBeginRepair, keys, press };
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

  it('binds the planet keys to the same controls, availability and refusals as the buttons', () => {
    const refusal = {
      resourceId: 'antimatter',
      currencyId: 'latinum',
      quantityUnits: 0,
      amount: 0,
      description: 'There is no Antimatter available here.',
    } satisfies ResourcePurchaseResult;
    const { keys, press, onPurchaseResource, onBeginRepair, onClose } = render(refusal);
    expect(keys.props.enabled).toBe(true);
    press('antimatter');
    press('deuranium');
    expect(onPurchaseResource.mock.calls).toEqual([[{ resourceId: 'antimatter' }], [{ resourceId: 'deuranium' }]]);
    // The purchase's own refusal text is shown, exactly as for a click.
    expect(hint.description).toBe('There is no Antimatter available here.');
    // R does nothing while the Repair button is unavailable (no quote here).
    press('repair');
    expect(onBeginRepair).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('starts a quoted repair and closes the panel on R, as the Repair button does', () => {
    const { control, press, onBeginRepair, onClose } = render(undefined, { repairing: false, cost: 40 });
    expect(control(42608).props.disabled).toBe(false);
    press('repair');
    expect(onBeginRepair).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    const busy = render(undefined, { repairing: true, cost: 40 });
    busy.press('repair');
    expect(busy.onBeginRepair).not.toHaveBeenCalled();
  });

  it('gives the planet keys no binding without a resource purchase owner', () => {
    hint = { name: '', description: '' };
    const tree = ContactArtwork({
      model: {
        raceId: null,
        kind: 'planet',
        id: 'planet',
        hostility: 'none',
        plane: contactContent.planes.find(plane => plane.id === 'UI-17')!,
        asset: null,
        texts: {},
      },
      scale: 100,
      offer: null,
      repair: { repairing: false, hull: 1, shields: 1, cost: null, resourceId: null },
      exitRef: null,
      onClose: vi.fn(),
      onPurchaseHint: vi.fn(),
      onBeginRepair: vi.fn(),
      onPurchaseCargo: vi.fn(),
      shipOffers: [],
      onPreviewShip: vi.fn(),
    });
    const keys = descendants(tree).find(node => node.type === PlanetServiceKeys)!;
    // Keys stay off unless the parent grants keyboard input.
    expect(keys.props.enabled).toBe(false);
    expect(() => (keys.props.onService as (service: PlanetService) => void)('antimatter')).not.toThrow();
  });
});
