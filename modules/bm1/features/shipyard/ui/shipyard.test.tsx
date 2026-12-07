/** Original nested selectors must remain actionable in their named slots;
 * preview integration cannot be inferred from passive artwork alone. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { selectPlanetContactView } from '@engine/ui/contact-selector';
import { selectRepairView } from '@engine/ui/repair-selector';
import { selectVesselOffers } from '@engine/ui/vessel-purchase-view';
import { readLocalJson } from '../../../../../tests/fixtures/local-evidence';
import pack from '../../../public/game/module.json';
import { rules } from '../../../rules';
import { hasRecoveryEvidence } from '../../../tests/recovery-evidence';
import { ContactArtwork } from '../../contact/ui/contact-artwork';
import { createContactReadModel } from '../../contact/ui/contact-read-model';
import { shipyardContent } from './shipyard-content';
import { ShipyardPreview } from './shipyard-preview';

const source = readLocalJson('analysis/bm1/COMMUNICATION_ARTWORK_RECOVERY.json');

describe('source shipyard controls and projection', () => {
  it.skipIf(!hasRecoveryEvidence)(
    'joins all six nested source handlers by item name, including reversed3/4 body order',
    () => {
      const selectors = source.states.find((state: { type: number }) => state.type === 4)!.selectors;
      shipyardContent.listingSlots.forEach(slot => {
        expect(
          selectors.find((selector: { name: string; offset: number }) => selector.name === `item${slot.slot + 1}`)
            ?.offset
        ).toBe(slot.offset);
      });
      expect(shipyardContent.listingSlots.find(slot => slot.slot === 2)?.offset).toBe(39536);
      expect(shipyardContent.listingSlots.find(slot => slot.slot === 3)?.offset).toBe(39223);
    }
  );
  it.skipIf(!hasRecoveryEvidence)(
    'mounts six listing controls, the correct Runabout preview and source self/return/fleet controls',
    () => {
      const game = createGameModule(pack, rules),
        store = createAppStore(game);
      store.getState().startGame('earth-officer');
      const offers = selectVesselOffers(store.getState(), game);
      const system = game.definition.systems.find(system => system.id === 1)!;
      const contact = selectPlanetContactView(store.getState(), game.definition)!;
      const markup = renderToStaticMarkup(
        <ContactArtwork
          model={createContactReadModel(contact, game.definition)}
          scale={100}
          offer={null}
          repair={selectRepairView(store.getState(), game)!}
          exitRef={null}
          onClose={() => {}}
          onPurchaseHint={() => {}}
          onBeginRepair={() => {}}
          onPurchaseCargo={() => {}}
          shipOffers={system.planet.offeredEntityDefinitionIds.map(
            id => offers.find(offer => offer.intent.vesselDefinitionId === id) ?? null
          )}
          onPreviewShip={() => {}}
        />
      );
      system.planet.offeredEntityDefinitionIds.forEach(id =>
        expect(markup).toContain(`aria-label="Inspect vessel ${id}"`)
      );
      const preview = renderToStaticMarkup(
        <ShipyardPreview
          offer={offers.find(offer => offer.intent.vesselDefinitionId === 7)!}
          definition={game.definition}
          busy={false}
          error={null}
          onExit={() => {}}
          onPurchase={() => {}}
        />
      );
      expect(preview).toContain('data-vessel-preview="7"');
      expect(preview).toContain('data-hud-text="Danube Runabout"');
      expect(preview).toContain('data-hud-text="1100"');
      expect(preview).toContain('aria-label="Buy ship for self" aria-disabled="false"');
      expect(preview).toContain('aria-label="Buy ship for fleet" aria-disabled="true"');
      expect(preview).toContain('data-source-control="82889"');
    }
  );
});
