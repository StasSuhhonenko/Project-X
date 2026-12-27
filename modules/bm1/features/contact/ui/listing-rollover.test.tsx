/** Planet ship listing rollovers publish source `rolloveritem` text into the
 * shared itemname/itemdesc hint; inspected without artwork pixels or a DOM. */
import { isValidElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createGameModule } from '@engine/content/game-module';
import type { EquipmentView } from '@engine/ui/equipment-view';
import type { VesselOfferView } from '@engine/ui/vessel-purchase-view';
import pack from '../../../public/game/module.json';
import { rules } from '../../../rules';
import { shipyardContent } from '../../shipyard/ui/shipyard-content';
import { ContactArtwork, planetListingRollover } from './contact-artwork';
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

const game = createGameModule(pack, rules);
const listed = shipyardContent.ships[0]!.definitionId;
const ship = game.definition.content.entityDefinitions.find(entity => entity.id === listed)!;

/** Only fields read by the listing are meaningful; the offer is display-only. */
function render(approval: VesselOfferView['approval'], marketAdjustment: number | null) {
  hint = { name: '', description: '' };
  const offer = { intent: { vesselDefinitionId: listed }, approval } as unknown as VesselOfferView;
  const equipment = marketAdjustment === null ? null : ({ marketAdjustment } as unknown as EquipmentView);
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
    shipOffers: [offer, null, null, null, null, null],
    onPreviewShip: vi.fn(),
    definition: game.definition,
    equipment,
  });
  return descendants(tree).find(node => node.props['data-listing-slot'] === 0)!;
}

describe('planet ship listing rollover', () => {
  it('writes name, adjusted list price and description on hover and clears on rollout', () => {
    const slot = render(null, -37);
    (slot.props.onPointerEnter as () => void)();
    expect(hint).toEqual({ name: `${ship.name} - ${ship.basePrice - 37} bars`, description: ship.description });
    (slot.props.onPointerLeave as () => void)();
    expect(hint).toEqual({ name: '', description: '' });
  });

  it('rolls over for keyboard focus and without an equipment market', () => {
    const slot = render(null, null);
    (slot.props.onFocus as () => void)();
    expect(hint.name).toBe(`${ship.name} - ${ship.basePrice} bars`);
    (slot.props.onBlur as () => void)();
    expect(hint).toEqual({ name: '', description: '' });
  });

  it('rejects non-ship identities and an absent definition', () => {
    const structure = game.definition.content.entityDefinitions.find(entity => entity.category === 'structure');
    if (structure) expect(planetListingRollover(game.definition, structure.id, 0)).toBeNull();
    expect(planetListingRollover(undefined, listed, 0)).toBeNull();
  });
});
