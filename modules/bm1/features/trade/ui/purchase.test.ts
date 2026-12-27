/** Check the contact panel's original text and hit regions. Shared trade tests
 * cover payment, cargo and stock. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameModuleSchema } from '@engine/content/schemas/game-module';
import type { PurchaseView } from '@engine/features/trade/purchase-view';
import type { SelectedContactView } from '@engine/ui/contact-view';
import moduleData from '../../../public/game/module.json';
import { layoutHudText } from '../../../shell/hud/hud-glyphs';
import { hasRecoveryEvidence } from '../../../tests/recovery-evidence';
import { CONTACT_BUY_OFFSET, contactContent } from '../../contact/ui/contact-content';
import { createContactController } from '../../contact/ui/contact-controller';
import { createContactReadModel } from '../../contact/ui/contact-read-model';
import { purchaseTexts } from './purchase-read-model';

const definition = GameModuleSchema.parse(moduleData);
const contact = {
  kind: 'npc-ship',
  raceId: null,
  displayName: null,
  alert: 'peaceful',
  targetsPlayer: false,
  id: 'entity-4',
  definitionId: 7,
  systemId: 1,
  relativeX: 0,
  relativeY: 0,
} satisfies SelectedContactView;
const offer: PurchaseView = Object.freeze({
  merchantEntityId: 'entity-4',
  merchantDefinitionId: 7,
  systemId: 1,
  goodsId: 'medical-supplies',
  label: 'Medical Supplies',
  stockTons: 8,
  pricePerTon: 3,
  currencyId: 'latinum',
  cargoTons: 0,
  cargoCapacity: 10,
  balance: 1500,
  canPurchaseOne: true,
  canPurchaseStock: true,
});

describe('bounded UI-18 selected ship purchase', () => {
  it.skipIf(!hasRecoveryEvidence)(
    'writes actual source offer and rollout strings; keeps greeting, identity and selling absent',
    () => {
      const script = readFileSync('analysis/bm1/scripts/Symbol-3-34761.as', 'utf8');
      const model = createContactReadModel(contact, definition, offer, 'offer');
      expect(model.texts).toEqual({
        shipclass: 'Danube Runabout',
        buy: 'Buy Goods',
        shiptext: "I have 8 tons of Medical Supplies if you're interested. Price is firm at 3 per ton.",
      });
      expect(purchaseTexts(offer, 'busy').shiptext).toBe('Are we done here? I am on a busy schedule.');
      expect(script).toContain(purchaseTexts(offer, 'busy').shiptext);
      expect(purchaseTexts(offer, 'none').shiptext).toBe('');
      expect(model.texts.sell).toBeUndefined();
      expect(model.texts.shipname).toBeUndefined();
      expect(model.asset).toBeNull();
    }
  );
  it.skipIf(!hasRecoveryEvidence)(
    'refreshes output from immutable finite stock and keeps source receivers and Hit geometry authoritative',
    () => {
      const next: PurchaseView = Object.freeze({
        ...offer,
        stockTons: 0,
        balance: 1476,
        cargoTons: 8,
        canPurchaseOne: false,
        canPurchaseStock: false,
      });
      expect(createContactReadModel(contact, definition, next, 'offer').texts.shiptext).toContain('I have 0 tons');
      expect(offer.stockTons).toBe(8);
      const plane = contactContent.planes.find(p => p.id === 'UI-18')!;
      const buy = plane.fields.find(f => f.field.variable === 'buy')!;
      expect(buy.field.offset).toBe(32662);
      expect(buy.field.alignment).toBe('center');
      expect(buy.transform).toEqual([1, 0, 0, 1, 315.55, 126.5]);
      const left = layoutHudText({ ...buy.field, alignment: 'left' }, 'Buy Goods')[0]!.x;
      expect(layoutHudText(buy.field, 'Buy Goods')[0]!.x).toBeGreaterThan(left);
      const baseline = JSON.parse(readFileSync('analysis/bm1/GAMEPLAY_BASELINE_RECOVERY.json', 'utf8'));
      const sourceBody: string = baseline.planes
        .find((p: { id: string }) => p.id === 'UI-18')
        .primitives.find((p: { name: string }) => p.name === 'buy').body;
      const positions = [...sourceBody.matchAll(/translate\(([^ ]+) ([^)]+)\) scale\(([^)]+)\)/g)].map(m => [
        Number(m[1]),
        Number(m[2]),
        Number(m[3]),
      ]);
      layoutHudText(buy.field, 'Buy Goods').forEach((glyph, index) => {
        expect(glyph.x).toBeCloseTo(positions[index]![0]!);
        expect(glyph.y).toBeCloseTo(positions[index]![1]!);
        expect(glyph.scale).toBe(positions[index]![2]);
      });
      expect(plane.controls.find(c => c.offset === CONTACT_BUY_OFFSET)).toMatchObject({
        left: 315.9480972290039,
        right: 371.5519027709961,
        top: 126,
        bottom: 137.5,
      });
      expect(plane.fields.some(f => f.field.variable === 'sell')).toBe(true);
    }
  );
  it('rejects stale identities and missing glyphs before publishing output', () => {
    expect(() =>
      createContactReadModel(contact, definition, { ...offer, merchantEntityId: 'entity-8' }, 'offer')
    ).toThrow(/identity/);
    expect(() => createContactReadModel(contact, definition, { ...offer, systemId: 12 }, 'offer')).toThrow(/identity/);
    expect(() => purchaseTexts({ ...offer, label: 'Unsupported 🛰' }, 'offer')).toThrow(/glyph unavailable/);
    expect(Object.isFrozen(createContactReadModel(contact, definition, offer, 'offer').texts)).toBe(true);
  });
  it('retains the source attachment while refreshing hints, clears it on close or selection change, and isolates sessions', () => {
    const controller = createContactController();
    controller.open('selected', 'entity-4');
    controller.purchaseHint('offer');
    controller.advance();
    controller.reconcile(null, 'entity-4');
    expect(controller.getSnapshot()).toMatchObject({ id: 'entity-4', purchaseHint: 'offer', scale: 20 });
    controller.purchaseHint('busy');
    expect(controller.getSnapshot().purchaseHint).toBe('busy');
    expect(Object.isFrozen(controller.getSnapshot())).toBe(true);
    controller.close();
    expect(controller.getSnapshot()).toMatchObject({ id: null, purchaseHint: 'none', scale: 0 });
    controller.open('selected', 'entity-4');
    controller.purchaseHint('offer');
    controller.reconcile(null, null);
    expect(controller.getSnapshot().purchaseHint).toBe('none');
    expect(createContactController().getSnapshot().route).toBeNull();
    controller.purchaseHint('offer');
    expect(controller.getSnapshot().purchaseHint).toBe('none');
  });
});
