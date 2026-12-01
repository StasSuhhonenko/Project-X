/** Format contact text from the host's current offer. The trade operation
 * checks what the player can buy when they act on the offer. */
import type { PurchaseView } from '@engine/features/trade/purchase-view';
import { contactContent } from '../../../ui/contact/contact-content';
import { PurchaseHintSchema, type PurchaseHint } from '../../../ui/contact/contact-controller';
import { layoutHudText } from '../../../shell/hud/hud-glyphs';

/** Source Symbol 3:34761 rollOver/rollOut. Empty entry deliberately avoids
 * fabricating the random NPC greeting copied by Page 1:25841 hail(). */
export function purchaseTexts(offer: PurchaseView, hint: PurchaseHint) {
  PurchaseHintSchema.parse(hint);
  const shiptext =
    hint === 'offer'
      ? `I have ${offer.stockTons} tons of ${offer.label} if you're interested. Price is firm at ${offer.pricePerTon} per ton.`
      : hint === 'busy'
        ? 'Are we done here? I am on a busy schedule.'
        : '';
  const texts = Object.freeze({ shiptext, buy: 'Buy Goods' });
  const plane = contactContent.planes.find(p => p.id === 'UI-18')!;
  plane.fields.forEach(({ field }) => layoutHudText(field, texts[field.variable as keyof typeof texts] ?? ''));
  return texts;
}
