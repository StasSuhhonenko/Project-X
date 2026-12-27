/** Read-only contact receiver projection. Mission offers/feedback are supplied
 * separately by MissionView and the mission presentation; gallery inputs never
 * stand in for authoritative world facts. */
import type { GameModuleDefinition } from '@engine/content/schemas/game-module';
import type { CommodityMarketView } from '@engine/features/trade/cargo-trade-view';
import type { PurchaseView } from '@engine/features/trade/purchase-view';
import { devFreeze } from '@engine/simulation/dev-checks';
import type { PlanetContactView, SelectedContactView } from '@engine/ui/contact-view';
import { layoutHudText } from '../../../shell/hud/hud-glyphs';
import { governmentLabel } from '../../../world/government-names';
import { purchaseTexts } from '../../trade/ui/purchase-read-model';
import { contactContent } from './contact-content';
import type { ContactHostility, HostileReply, PurchaseHint } from './contact-controller';

/** Hostile hail text. The greeting is Page-1-25841.as:1007; the rollover and
 * the two answers are the Apologize branch of Symbol-3-33268.as:24–36. */
export const hostileHailTexts = devFreeze({
  jammed: 'zzzzsssshhhhhh....',
  apologize: 'Apologize',
  replies: devFreeze({
    rollover: 'What do you want?',
    accepted: 'Apology accepted...do not let it happen again.',
    refused: "Apology not accepted. I'm going to enjoy destroying your ship.",
  }),
});

/** A hailed ship's fixed hostility and its latest reply. */
export interface HailState {
  readonly hostility: ContactHostility;
  readonly reply: HostileReply;
}
const peacefulHail: HailState = devFreeze({ hostility: 'none', reply: 'none' });

/** A ship on alert jams its greeting; if it is also targeting the player, the
 * player may apologize instead of trading. Planets and stations never do. */
export function hailHostility(contact: PlanetContactView | SelectedContactView): ContactHostility {
  if (contact.kind !== 'npc-ship' || contact.alert !== 'combat') return 'none';
  return contact.targetsPlayer ? 'apology' : 'jammed';
}

/** A frozen, glyph-preflighted contact presentation without simulation handles. */
export interface ContactReadModel {
  readonly kind: (PlanetContactView | SelectedContactView)['kind'];
  readonly id: string;
  readonly hostility: ContactHostility;
  readonly raceId: number | null;
  readonly plane: (typeof contactContent.planes)[number];
  readonly asset: string | null;
  readonly texts: Readonly<Record<string, string>>;
}

/** Resolves immutable content into source receivers. Missing content or glyphs
 * throw before publication; unavailable simulation values stay absent. The
 * supplied systems include the host's effective completed placements. Returned
 * planes, transforms and text are frozen and grant no gameplay mutation access. */
export function createContactReadModel(
  contact: PlanetContactView | SelectedContactView,
  definition: GameModuleDefinition,
  purchase: PurchaseView | null = null,
  purchaseHint: PurchaseHint = 'none',
  market: CommodityMarketView | null = null,
  { hostility, reply }: HailState = peacefulHail
): ContactReadModel {
  if (hostility !== 'none' && contact.kind !== 'npc-ship') throw new Error('Only a ship hail can be hostile');
  const system = definition.systems.find(s => s.id === contact.systemId);
  if (!system) throw new Error('Contact system is unavailable');
  const id = contact.kind === 'planet' ? 'UI-17' : contact.kind === 'station' ? 'UI-19' : 'UI-18';
  const plane = contactContent.planes.find(p => p.id === id)!;
  let texts: Readonly<Record<string, string>> = {};
  let asset: string | null = null;
  if (contact.kind === 'planet') {
    const art = contactContent.planets.find(
      p => p.systemId === system.id && p.surfaceTypeId === system.planet.surfaceTypeId
    );
    const governmentName = governmentLabel(definition.governments, system.governmentId);
    if (!art || governmentName === undefined) throw new Error('Contact planet artwork or government is unavailable');
    asset = art.asset;
    texts = {
      commname: system.name,
      commtext: system.planet.description,
      govttype: governmentName,
      ...(contact.populationBillions !== null && contact.populationBillions !== undefined
        ? { population: `Population: ${contact.populationBillions} bil` }
        : {}),
      ...(contact.strength !== null && contact.strength !== undefined
        ? { strength: `Strength: ${contact.strength}` }
        : {}),
    };
    // Both values come from the frozen current-world projection, including
    // signed exhaustion after evacuation or construction.
  }
  if (contact.kind === 'station') {
    const placement = system.stations.find(
      s => s.id === contact.stationId && s.structureDefinitionId === contact.definitionId
    );
    const art = contactContent.stations.find(s => s.definitionId === contact.definitionId);
    if (!placement) throw new Error('Contact station placement is unavailable');
    // The Sphere opens type 9 in the source. Its recovered frame 82 portrait
    // (Symbol 7, Media194) has no staged contact asset in this distribution.
    const sphere =
      contact.definitionId === 82
        ? definition.content.entityDefinitions.find(entity => entity.id === contact.definitionId)
        : null;
    const typeLabel = art?.typeLabel ?? sphere?.name;
    if (!typeLabel) throw new Error('Contact station artwork is unavailable');
    asset = art?.asset ?? null;
    texts = { stationname: `${placement.name} - ${typeLabel}` };
  }
  if (contact.kind === 'npc-ship') {
    const ship = definition.content.entityDefinitions.find(e => e.id === contact.definitionId && e.category === 'ship');
    if (!ship) throw new Error('Contact ship definition is unavailable');
    texts = { shipclass: ship.name, ...(contact.displayName ? { shipname: contact.displayName } : {}) };
    if (purchase) {
      if (
        purchase.merchantEntityId !== contact.id ||
        purchase.merchantDefinitionId !== contact.definitionId ||
        purchase.systemId !== contact.systemId
      )
        throw new Error('Purchase contact identity is unavailable');
      texts = { ...texts, ...purchaseTexts(purchase, purchaseHint) };
    }
    if (
      market?.merchantEntityId === contact.id &&
      market.systemId === contact.systemId &&
      market.rows.some(row => row.sell)
    )
      texts = { ...texts, sell: 'Sell Goods' };
    const demand = market?.merchantEntityId === contact.id ? market.rows.find(row => row.sell) : null;
    if (purchaseHint === 'demand' && demand)
      texts = {
        ...texts,
        shiptext: `I am in the market for up to ${demand.advertisedTons} tons of ${demand.label}. If you have some I'll gladly buy them for ${demand.pricePerTon} bars per ton.`,
      };
    // Buy rollover text still replaces a jammed greeting, as in the source.
    if (hostility !== 'none' && !texts.shiptext) texts = { ...texts, shiptext: hostileHailTexts.jammed };
    // Apologize replaces Sell Goods and blanks Buy Goods, whose handlers then
    // do nothing (Symbol-3-34761.as checks for the Buy Goods label).
    if (hostility === 'apology') texts = { ...texts, sell: hostileHailTexts.apologize, buy: '' };
    if (hostility === 'apology' && reply !== 'none') texts = { ...texts, shiptext: hostileHailTexts.replies[reply] };
  }
  plane.fields.forEach(({ field }) => layoutHudText(field, texts[field.variable] ?? ''));
  return devFreeze({
    kind: contact.kind,
    id: contact.id,
    hostility,
    raceId: contact.kind === 'npc-ship' ? contact.raceId : null,
    plane,
    asset,
    texts: devFreeze(texts),
  });
}
