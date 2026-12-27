/** A hostile ship's hail: jammed greeting, Apologize in place of trade, and the
 * ship's spoken answers. Artwork dispatch is inspected without rendering. */
import { isValidElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { GameModuleSchema } from '@engine/content/schemas/game-module';
import type { StandDownOutcome } from '@engine/features/stand-down/stand-down';
import type { PurchaseView } from '@engine/features/trade/purchase-view';
import type { PlanetContactView, SelectedContactView } from '@engine/ui/contact-view';
import moduleData from '../../../public/game/module.json';
import { SourceControl } from '../../../shell/source-control';
import { ContactArtwork } from './contact-artwork';
import { CONTACT_BUY_OFFSET } from './contact-content';
import { createContactController } from './contact-controller';
import { createContactReadModel, hailHostility, hostileHailTexts, type HailState } from './contact-read-model';

vi.mock('react', async importOriginal => ({
  ...(await importOriginal<typeof import('react')>()),
  useState: (initial: unknown) => [initial, () => {}],
}));

const definition = GameModuleSchema.parse(moduleData);
const identity = { id: 'entity-4', systemId: 1, relativeX: 0, relativeY: 0 };
const ship = (alert: 'peaceful' | 'combat', targetsPlayer: boolean) =>
  ({
    ...identity,
    kind: 'npc-ship',
    definitionId: 7,
    raceId: null,
    displayName: null,
    alert,
    targetsPlayer,
  }) satisfies SelectedContactView;
const planet = {
  ...identity,
  id: 'entity-2',
  kind: 'planet',
  strength: null,
  populationBillions: null,
} satisfies PlanetContactView;
const offer: PurchaseView = {
  merchantEntityId: identity.id,
  merchantDefinitionId: 7,
  systemId: 1,
  goodsId: 'food',
  label: 'Food',
  stockTons: 5,
  pricePerTon: 10,
  currencyId: 'latinum',
  cargoTons: 0,
  cargoCapacity: 50,
  balance: 1000,
  canPurchaseOne: true,
  canPurchaseStock: true,
};
const apologyHail = (reply: HailState['reply'] = 'none'): HailState => ({ hostility: 'apology', reply });
/** Source script offsets: each authored body offset plus the 88-byte header. */
const SELL_SCRIPT = 33180 + 88;
const BUY_SCRIPT = CONTACT_BUY_OFFSET + 88;

type Props = Record<string, unknown> & { children?: unknown };
function descendants(node: unknown): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(descendants);
  if (!isValidElement<Props>(node)) return [];
  return [node, ...descendants(node.props.children)];
}
function render(hail: HailState, outcome: StandDownOutcome = 'accepted') {
  const onRequestStandDown = vi.fn(() => outcome);
  const onHostileReply = vi.fn();
  const onClose = vi.fn();
  const onPurchaseCargo = vi.fn();
  const onPurchaseHint = vi.fn();
  const model = createContactReadModel(ship('combat', true), definition, offer, 'none', null, hail);
  const tree = ContactArtwork({
    model,
    scale: 100,
    offer,
    repair: { repairing: false, hull: 1, shields: 1, cost: null, resourceId: null },
    exitRef: null,
    onClose,
    onPurchaseHint,
    onHostileReply,
    onRequestStandDown,
    onBeginRepair: vi.fn(),
    onPurchaseCargo,
    shipOffers: [],
    onPreviewShip: vi.fn(),
  });
  const control = (offset: number) =>
    descendants(tree).find(
      node => node.type === SourceControl && (node.props.control as { scriptOffset: number }).scriptOffset === offset
    )!;
  const wrapper = (offset: number) => descendants(tree).find(node => node.key === String(offset))!;
  return { control, wrapper, onRequestStandDown, onHostileReply, onClose, onPurchaseCargo, onPurchaseHint };
}

describe('hostile ship hail', () => {
  it('fixes the hail hostility from the ship posture; planets and stations never are hostile', () => {
    expect(hailHostility(planet)).toBe('none');
    expect(hailHostility(ship('peaceful', true))).toBe('none');
    expect(hailHostility(ship('combat', false))).toBe('jammed');
    expect(hailHostility(ship('combat', true))).toBe('apology');
  });

  it('jams the greeting of a ship on alert but keeps its trade when it is not after the player', () => {
    const jammed = { hostility: 'jammed', reply: 'none' } as const;
    const model = createContactReadModel(ship('combat', false), definition, offer, 'none', null, jammed);
    expect(model.texts).toMatchObject({ shiptext: 'zzzzsssshhhhhh....', buy: 'Buy Goods' });
    expect(model.texts.sell).toBeUndefined();
    // The Buy rollover still speaks over the jammed greeting, as in the source.
    const offered = createContactReadModel(ship('combat', false), definition, offer, 'offer', null, jammed);
    expect(offered.texts.shiptext).toBe("I have 5 tons of Food if you're interested. Price is firm at 10 per ton.");
  });

  it('replaces Sell with Apologize, blanks Buy, and shows each reply with source glyphs', () => {
    expect(
      createContactReadModel(ship('combat', true), definition, offer, 'none', null, apologyHail()).texts
    ).toMatchObject({ shiptext: hostileHailTexts.jammed, sell: 'Apologize', buy: '' });
    (['rollover', 'accepted', 'refused'] as const).forEach(reply => {
      const model = createContactReadModel(ship('combat', true), definition, offer, 'none', null, apologyHail(reply));
      expect(model.texts.shiptext).toBe(hostileHailTexts.replies[reply]);
    });
    expect(hostileHailTexts.replies).toEqual({
      rollover: 'What do you want?',
      accepted: 'Apology accepted...do not let it happen again.',
      refused: "Apology not accepted. I'm going to enjoy destroying your ship.",
    });
    expect(() => createContactReadModel(planet, definition, null, 'none', null, apologyHail())).toThrow(/ship hail/);
  });

  it('keeps hostility and the latest reply for the open hail only', () => {
    const controller = createContactController();
    expect(() => controller.open('planet', 'entity-2', 'apology')).toThrow(/planet/);
    expect(() => controller.open('selected', 'entity-4', 'angry' as never)).toThrow(/hostility/);
    controller.open('selected', 'entity-4', 'jammed');
    controller.reply('accepted');
    // Only an apology hail has replies.
    expect(controller.getSnapshot()).toMatchObject({ hostility: 'jammed', reply: 'none' });
    controller.open('selected', 'entity-4', 'apology');
    controller.reply('rollover');
    controller.reply('refused');
    expect(controller.getSnapshot()).toMatchObject({ hostility: 'apology', reply: 'refused' });
    expect(() => controller.reply('sorry' as never)).toThrow(/reply/);
    controller.close();
    expect(controller.getSnapshot()).toMatchObject({ hostility: 'none', reply: 'none' });
    controller.open('selected', 'entity-4', 'apology');
    expect(controller.getSnapshot().reply).toBe('none');
  });

  it('asks the store on Apologize and keeps the panel open with the answer', () => {
    const accepted = render(apologyHail());
    expect(accepted.control(SELL_SCRIPT).props).toMatchObject({ label: 'Apologize', disabled: false });
    (accepted.control(SELL_SCRIPT).props.onActivate as () => void)();
    expect(accepted.onRequestStandDown).toHaveBeenCalledWith('entity-4');
    expect(accepted.onHostileReply).toHaveBeenCalledWith('accepted');
    expect(accepted.onClose).not.toHaveBeenCalled();
    const refused = render(apologyHail(), 'refused');
    (refused.control(SELL_SCRIPT).props.onActivate as () => void)();
    expect(refused.onHostileReply).toHaveBeenCalledWith('refused');
    // A request that no longer applies leaves the shown answer alone.
    const stale = render(apologyHail('accepted'), 'unavailable');
    (stale.control(SELL_SCRIPT).props.onActivate as () => void)();
    expect(stale.onRequestStandDown).toHaveBeenCalledOnce();
    expect(stale.onHostileReply).not.toHaveBeenCalled();
  });

  it('speaks the Apologize rollover, stays silent on rollout and leaves the blank Buy inert', () => {
    const f = render(apologyHail());
    (f.wrapper(33180).props.onPointerEnter as () => void)();
    (f.wrapper(33180).props.onPointerLeave as () => void)();
    expect(f.onHostileReply.mock.calls).toEqual([['rollover']]);
    expect(f.control(BUY_SCRIPT).props.disabled).toBe(true);
    (f.wrapper(CONTACT_BUY_OFFSET).props.onPointerEnter as () => void)();
    (f.control(BUY_SCRIPT).props.onActivate as () => void)();
    expect(f.onPurchaseHint).not.toHaveBeenCalled();
    expect(f.onPurchaseCargo).not.toHaveBeenCalled();
  });
});
