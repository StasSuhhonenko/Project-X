import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import type { EquipmentAssessment } from '@engine/simulation/features/equipment';
import { selectEquipmentView } from '@engine/ui/equipment-view';
import pack from '../../../public/game/module.json';
import { rules } from '../../../rules';
import { equipmentContent } from './equipment-content';
import { EquipmentStationOffers } from './equipment-station-offers';

function setup(refusal: EquipmentAssessment['refusal'] = null) {
  const game = createGameModule(pack, rules),
    store = createAppStore(game);
  store.getState().startGame('vulcan-explorer');
  const station = store
    .getState()
    .world!.entities.find(e => e.kind === 'station' && e.stationId === 'vulcan-university')!;
  store.getState().selectTarget(station.id);
  const view = selectEquipmentView(store.getState(), game)!;
  const offer = view.offers[1]!;
  const projected = {
    ...view,
    offers: [null, { ...offer, refusal, intent: refusal ? null : offer.intent }, null, null, null, null].map(
      o => o ?? { weaponDefinitionId: null, refusal: null, price: null, resourceId: null, intent: null }
    ),
  };
  const hint = vi.fn(),
    command = vi.fn();
  const tree = EquipmentStationOffers({
    view: projected,
    definition: game.definition,
    onHint: hint,
    onCommand: command,
  });
  const group = (tree.props.children as ReactElement<any>[])[1]!;
  return { tree, group, hint, command, offer, view, game };
}
describe('original technology and training offer controls', () => {
  it('uses recovered art and original hover text in the existing six-position listing', () => {
    const { tree, group, hint, view, game } = setup();
    const item = game.catalog.getWeaponDefinition(40)!;
    group.props.onPointerEnter();
    expect(hint).toHaveBeenLastCalledWith(
      item.name + ' - ' + (item.basePrice + view.marketAdjustment) + ' bars',
      item.description
    );
    expect(renderToStaticMarkup(tree)).toContain('Buy equipment 40');
    expect(
      equipmentContent.icons.filter(i => [31, 32, 33, 34, 35, 36, 37, 40, 41, 42, 43].includes(i.id))
    ).toHaveLength(11);
  });
  it.each([
    ['ship-too-small', 'Your ship is too small to fit this.'],
    ['funds', 'You do not have enough latinum to buy this.'],
    ['duplicate', 'You already have this.'],
    ['inventory-full', 'No free equipment positions.'],
    ['unavailable', 'Equipment transaction is unavailable.'],
  ] as const)('shows %s refusal without dispatching', (refusal, message) => {
    const { group, hint, command } = setup(refusal);
    group.props.children[1].props.onActivate();
    expect(hint.mock.lastCall![1]).toBe(message);
    expect(command).not.toHaveBeenCalled();
  });
  it('dispatches the existing session-bound purchase intent', () => {
    const { group, command, offer } = setup();
    group.props.children[1].props.onActivate();
    expect(command).toHaveBeenCalledWith(offer.intent);
  });
});
