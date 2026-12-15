/** Original mission receivers and host-intent dispatch, without browser timing
 * or native visual-parity claims. Static rendering exercises actual controls. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { selectMissionView } from '@engine/features/missions/mission-view';
import { selectPlanetContactView } from '@engine/ui/contact-view';
import { selectRepairView } from '@engine/ui/repair-view';
import { createCommunicationController } from '../features/communication/ui/communication-controller';
import { ContactArtwork } from '../features/contact/ui/contact-artwork';
import { createContactReadModel } from '../features/contact/ui/contact-read-model';
import { missionData } from '../features/missions/mission-data';
import { MissionPanel } from '../features/missions/ui/mission-panel';
import {
  acceptanceText,
  contractTexts,
  negotiationLoss,
  negotiationSuccess,
} from '../features/missions/ui/mission-text';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { hudContent } from '../shell/hud/hud-content';
import { createTransportInput } from '../shell/transport-input';

const game = createGameModule(pack, rules);
const setup = () => {
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  return store;
};

describe('Mission presentation', () => {
  it('enables the actual planet Trade hit and retains exact rollover/refusal variants', () => {
    const store = setup(),
      contract = selectMissionView(store.getState(), game)!.offers.find(o => o.ref.kind === 'planet')!;
    const planet = selectPlanetContactView(store.getState(), game.definition)!;
    const html = renderToStaticMarkup(
      <ContactArtwork
        model={createContactReadModel(planet, game.definition)}
        scale={100}
        offer={null}
        repair={selectRepairView(store.getState(), game)!}
        exitRef={null}
        onClose={() => {}}
        onPurchaseHint={() => {}}
        onBeginRepair={() => {}}
        onPurchaseCargo={() => {}}
        shipOffers={[]}
        onPreviewShip={() => {}}
        definition={game.definition}
        contract={contract}
        onAcceptContract={() => true}
      />
    );
    expect(html).toMatch(/aria-label="Trade" aria-disabled="false"[^>]*data-source-control="40563"/);
    const hazard = { ...contract, offer: { ...contract.offer, hazardPayPerTon: 3, basePayPerTon: 2 } };
    expect(contractTexts(hazard, game.definition, 9, true).description).toMatch(
      /2 bars of latinum per ton of cargo you can deliver \+ 3 bars per ton in hazard pay\.$/
    );
    expect(contractTexts(hazard, game.definition, 0, true).description).toBe('There is no one to trade with here.');
    expect(contractTexts(null, game.definition, 0, true).description).toBe('No trade offers here.');
    expect(contractTexts(null, game.definition, 9, false).description).toBe('There are no trade offers here.');
    expect(
      acceptanceText({ ...contract, acceptance: { refusal: 'You have no cargo room to accept. Dump some cargo.' } })
    ).toBe('You have no cargo room to accept. Dump some cargo.');
  });
  it('renders source station Close/Negotiate/Accept and disables repeated negotiation', () => {
    const store = setup(),
      row = selectMissionView(store.getState(), game)!.offers.find(o => o.ref.kind === 'station')!;
    const render = (negotiated: boolean) =>
      renderToStaticMarkup(
        <MissionPanel
          contract={{ ...row, offer: { ...row.offer, negotiated } }}
          definition={game.definition}
          scale={100}
          onClose={() => {}}
          onAccept={() => true}
          onNegotiate={() => true}
        />
      );
    const html = render(false);
    expect(html).toContain('data-source-control="10214"');
    expect(html).toContain('data-source-control="11118"');
    expect(html).toContain('aria-label="Close cargo mission"');
    expect(html).toMatch(/aria-label="Negotiate" aria-disabled="false"/);
    expect(render(true)).toMatch(/aria-label="Negotiate" aria-disabled="true"/);
    expect(negotiationSuccess).toBe('You skillfully negotiate a better price for this cargo run.');
    expect(negotiationLoss).toContain('Your greed has lost you this opportunity.');
    expect(missionData.stationListings.some(row => row.slots.length > 0)).toBe(true);
  });
  it('binds HUD body21758 and T to one transport intent with the source20-frame latch and focus release', () => {
    expect(hudContent.planes.find(p => p.id === 'UI-09')!.controls.find(c => c.offset === 21758)?.action).toBe(
      'transport'
    );
    const intent = vi.fn(() => true),
      input = createTransportInput(intent);
    input.activate(); // HUD release uses this same binding.
    expect(intent).toHaveBeenCalledTimes(1);
    input.key(true);
    input.advance(); // T is sampled at the source frame cadence.
    expect(intent).toHaveBeenCalledTimes(2);
    Array.from({ length: 19 }).forEach(() => input.advance());
    expect(intent).toHaveBeenCalledTimes(2);
    input.advance();
    expect(intent).toHaveBeenCalledTimes(3);
    input.release();
    Array.from({ length: 30 }).forEach(() => input.advance());
    expect(intent).toHaveBeenCalledTimes(3);
    expect(
      hudContent.planes
        .find(p => p.id === 'UI-11')!
        .controls.filter(c => c.action === 'cargo-row-hint')
        .flatMap(c => (c.cargoSlot === undefined ? [] : [c.cargoSlot]))
    ).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
  it('uses the existing type13 event receiver for complete surface messages', () => {
    const controller = createCommunicationController(null);
    const message = '    ' + 'x'.repeat(2000);
    controller.showScan(message);
    expect(controller.getSnapshot().report?.message).toBe(message);
    expect(controller.getSnapshot().observed).toBe(0);
  });
});
