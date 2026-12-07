/** Station selectors exercise recovered geometry, real activation callbacks,
 * C2 prestige projection and the visibly unavailable C11 Fleet control. */
import { readFileSync } from 'node:fs';
import { isValidElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { createPixiSceneDefinition } from '@engine/rendering/pixi/configuration';
import { selectVesselOffers } from '@engine/ui/vessel-purchase-view';
import { readLocalJson } from '../../../../../tests/fixtures/local-evidence';
import pack from '../../../public/game/module.json';
import spatial from '../../../public/game/spatial.json';
import { rules } from '../../../rules';
import { hasRecoveryEvidence } from '../../../tests/recovery-evidence';
import { contactSceneAssets } from '../../contact/ui/contact-presentation';
import { equipmentContent } from '../../equipment/ui/equipment-content';
import { shipyardAsset, shipyardContent } from './shipyard-content';
import { ShipyardPreview } from './shipyard-preview';
import { requestStationShipPreview, STATION_SHIP_PRESTIGE_REFUSAL, StationShipOffers } from './station-ship-offers';

const source = readLocalJson('analysis/bm1/COMMUNICATION_ARTWORK_RECOVERY.json');

const game = createGameModule(pack, rules);
function setup() {
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  const station = store
    .getState()
    .world!.entities.find(entity => entity.kind === 'station' && entity.stationId === 'earth-6')!;
  store.getState().selectTarget(station.id);
  const offers = selectVesselOffers(store.getState(), game).filter(
    offer => offer.intent.stationEntityId === station.id
  );
  return { offers };
}
function elements(node: unknown): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children)];
}

describe('station type23 inquiry and selectors', () => {
  it.skipIf(!hasRecoveryEvidence)(
    'opens at size times15 and refuses below it, missing standing or a foreign system with exact event13 text',
    () => {
      const open = vi.fn(),
        refuse = vi.fn();
      requestStationShipPreview(1, 2, { systemId: 1, value: 30 }, open, refuse);
      expect(open).toHaveBeenCalledOnce();
      [{ systemId: 1, value: 29 }, { systemId: 2, value: 1000 }, null].forEach(standing =>
        requestStationShipPreview(1, 2, standing, open, refuse)
      );
      expect(open).toHaveBeenCalledOnce();
      expect(refuse.mock.calls).toEqual(Array.from({ length: 3 }, () => [STATION_SHIP_PRESTIGE_REFUSAL]));
      expect(readFileSync('analysis/bm1/scripts/Symbol-3-99010.as', 'utf8')).toContain(STATION_SHIP_PRESTIGE_REFUSAL);
    }
  );
  it.skipIf(!hasRecoveryEvidence)(
    'renders six actionable selectors with station matrices and the inverse recovered preview transform',
    () => {
      const { offers } = setup();
      const onPreview = vi.fn();
      const props = { offers, onPreview, onHint: vi.fn(), definition: game.definition, marketAdjustment: 0 };
      const markup = renderToStaticMarkup(<StationShipOffers {...props} />);
      expect(markup.match(/data-station-ship-slot=/g)).toHaveLength(6);
      equipmentContent.stationSlots.forEach(slot =>
        expect(markup).toContain('data-source-control="' + (slot.offset + 88) + '"')
      );
      const preview = source.previewInstance.stageMatrix;
      expect(markup).toContain('scale(' + 1 / preview.a + ') translate(-' + preview.tx + ' -' + preview.ty + ')');
      // Invoke the actual SourceControl activation supplied by the selector.
      const controls = elements(StationShipOffers(props)).filter(
        element => typeof element.props.onActivate === 'function'
      );
      expect(controls).toHaveLength(6);
      (controls[3]!.props.onActivate as () => void)();
      expect(onPreview).toHaveBeenCalledWith(7);
    }
  );
  it.skipIf(!hasRecoveryEvidence)(
    'shows station type23 identity with Self, Exit and disabled Fleet on the labelled panel adaptation',
    () => {
      const { offers } = setup();
      const markup = renderToStaticMarkup(
        <ShipyardPreview
          offer={offers[0]!}
          definition={game.definition}
          busy={false}
          error={null}
          onExit={() => {}}
          onPurchase={() => {}}
        />
      );
      expect(markup).toContain('data-source-preview-type="23"');
      expect(markup).toContain('data-panel-adaptation="planet-symbol117-for-station-symbol172"');
      expect(markup).toContain('aria-label="Buy ship for fleet" aria-disabled="true"');
      expect(markup).toContain('aria-label="Buy ship for self" aria-disabled="false"');
      expect(markup).toContain('aria-label="Exit ship preview"');
    }
  );
  it('prepares station-only ship icons before contact attachment', () => {
    const system = game.definition.systems.find(system => system.id === 1)!;
    const utopia = system.stations.find(station => station.id === 'earth-5')!;
    const assets = contactSceneAssets({
      definition: createPixiSceneDefinition(game.definition, spatial),
      systemId: 1,
      stationDefinitionIds: [utopia.structureDefinitionId],
      equipmentOfferIds: [],
      stationMarket: false,
    });
    expect(assets).toContain(shipyardAsset(shipyardContent.ships.find(ship => ship.definitionId === 38)!.asset));
  });
});
