import type { ReactElement } from 'react';
import { expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { selectEquipmentView } from '@engine/ui/equipment-view';
import { EquipmentStationOffers } from '../features/equipment/ui/equipment-station-offers';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { hudContent } from '../shell/hud/hud-content';
import { TechnologySlots } from '../shell/hud/technology-slots';

it('flag hover states the original drop contract and rollout clears it', () => {
  const onHint = vi.fn(),
    onCommand = vi.fn();
  const intent = { operation: 'drop', weaponDefinitionId: 46, inventoryIndex: 0 } as never;
  const tree = TechnologySlots({
    slots: hudContent.planes.find(p => p.id === 'UI-12')!.itemSlots!,
    technologyWeaponIds: [46, null, 20],
    dropIntents: [intent, null, null],
    names: ['Earth Empire Flag', '', 'Passive'],
    onHint,
    onCommand,
  });
  const slots = tree.props.children as (ReactElement<any> | null)[];
  expect(slots[1]).toBeNull();
  slots[0]!.props.onPointerEnter();
  expect(onHint).toHaveBeenLastCalledWith('Earth Empire Flag...click to drop it.');
  slots[0]!.props.onPointerLeave();
  expect(onHint).toHaveBeenLastCalledWith('');
  slots[0]!.props.children[1].props.onActivate();
  expect(onCommand).toHaveBeenCalledWith(intent);
  slots[2]!.props.onPointerEnter();
  expect(onHint).toHaveBeenLastCalledWith('Passive...');
});
it('duplicate click writes the same original message to hint and description', () => {
  const game = createGameModule(pack, rules),
    store = createAppStore(game);
  store.getState().startGame('cardassian-gul');
  const save = JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot()));
  save.world.entities.find((e: { kind: string }) => e.kind === 'player-ship').equipment.technologyWeaponIds = [48];
  store.getState().restoreSaveSnapshot(save);
  const station = store.getState().world!.entities.find(e => e.kind === 'station' && e.stationId === 'cardassia-156')!;
  store.getState().selectTarget(station.id);
  const onHint = vi.fn(),
    onCommand = vi.fn();
  const tree = EquipmentStationOffers({
    view: selectEquipmentView(store.getState(), game)!,
    definition: game.definition,
    onHint,
    onCommand,
  });
  const icon = tree.props.children[1] as ReactElement<any>;
  icon.props.children[1].props.onActivate();
  expect(onHint).toHaveBeenCalledWith(expect.stringContaining('bars'), 'You already have this.');
  expect(onCommand).not.toHaveBeenCalled();
});
