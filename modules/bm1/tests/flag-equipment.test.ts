import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { applyEquipmentIntent, assessEquipment, type EquipmentIntent } from '@engine/simulation/features/equipment';
import { parseWorldState, selectPlayerEntity } from '@engine/simulation/model/world-state';
import { selectEquipmentView } from '@engine/ui/equipment-view';
import pack from '../public/game/module.json';
import { rules } from '../rules';

const flags = [46, 47, 48, 50, 51, 52, 56, 58, 59];
function setup(technologies: (number | null)[] = [], balance = 10000, adjustment = 0, empire = false) {
  const game = createGameModule(pack, rules);
  const store = createAppStore(game);
  store.getState().startGame('cardassian-gul');
  const initial = store.getState().world!;
  const player = selectPlayerEntity(initial);
  const station = initial.entities.find(e => e.kind === 'station' && e.stationId === 'cardassia-156')!;
  let world = parseWorldState({
    ...initial,
    selectedTargetEntityId: station.id,
    ...(empire ? { governments: [{ systemId: 50, governmentId: 16 }] } : {}),
    entities: initial.entities.map(e =>
      e.id === player.id
        ? {
            ...player,
            inventory: { ...player.inventory, resources: { ...player.inventory.resources, latinum: balance } },
            equipment: { ...player.equipment!, technologyWeaponIds: technologies, marketAdjustment: adjustment },
          }
        : e
    ),
  });
  const intent = (
    operation: EquipmentIntent['operation'] = 'purchase',
    id: number | null = 48,
    index = 0
  ): EquipmentIntent => ({
    sessionRevision: store.getState().sessionRevision,
    revision: selectPlayerEntity(world).equipment!.revision,
    systemId: 50,
    playerDefinitionId: player.definitionId,
    operation,
    weaponDefinitionId: id,
    inventoryIndex: index,
    channel: 0,
    stationEntityId: station.id,
  });
  return {
    game,
    store,
    intent,
    player: () => selectPlayerEntity(world),
    world: () => world,
    apply: (input = intent()) => (world = applyEquipmentIntent(world, game, store.getState().sessionRevision, input)),
    view: () => selectEquipmentView({ ...store.getState(), world }, game),
  };
}
describe('faction technology ownership', () => {
  it('publishes exactly seven authored seller positions and no unsold or placeholder flags', () => {
    const offers = pack.systems.flatMap(s =>
      s.stations.flatMap(t =>
        t.equipmentOffers.flatMap((id, index) =>
          id !== null && id >= 46 ? [`${s.id}/${t.name}/${index + 1}/${id}`] : []
        )
      )
    );
    expect(offers.sort()).toEqual(
      [
        '1/Stardock Alpha/6/46',
        '38/Kempek/1/47',
        '50/Clak Nor/2/48',
        '12/Vulcan South U/2/50',
        '31/Praetor Center/1/51',
        '14/Contracts End/1/52',
        '18/Yard 2/1/56',
      ].sort()
    );
    expect(pack.equipment.technologyWeaponIds.filter(id => id >= 46)).toEqual(flags);
    flags.forEach(id =>
      expect(pack.content.weaponDefinitions.find(w => w.id === id)).toMatchObject({
        basePrice: 1000,
        minimumSizeClass: 0,
      })
    );
  });
  it.each([-49, 0, 49])('uses signed adjustment %i, equality guard and floored debit', adjustment => {
    const balance = Math.max(1000 + adjustment / 2, 1000 - adjustment / 2);
    const s = setup([], balance, adjustment);
    s.apply();
    expect(s.player().inventory.resources.latinum).toBe(Math.floor(balance - 1000 + adjustment / 2));
    expect(s.player().equipment!.technologyWeaponIds).toEqual([48]);
  });
  it('refuses insufficient funds, stale offers and empire purchases atomically', () => {
    [setup([], 999), setup([46], 10000, 0, true)].forEach(s => {
      const before = s.world();
      s.apply();
      expect(s.world()).toBe(before);
    });
    const s = setup();
    const before = s.world();
    s.apply(s.intent('purchase', 46));
    expect(s.world()).toBe(before);
  });
  it('replaces flags in the first empty position and retains passive technology', () => {
    const s = setup([20, 46, 21, 59]);
    s.apply();
    expect(s.player().equipment!.technologyWeaponIds).toEqual([20, 48, 21]);
    expect(s.player().equipment!.ownedWeaponIds).not.toContain(48);
  });
  it('keeps duplicate refusal pure even with other held flags', () => {
    const s = setup([20, 48, 59]);
    const before = s.world();
    expect(assessEquipment(before, s.game, 48, 'purchase').refusal).toBe('duplicate');
    s.apply();
    expect(s.world()).toBe(before);
  });
  it('replaces a flag in a full inventory without charging for a failed insertion', () => {
    const s = setup([46, 47, 50, 51, 52, 56, 58, 59, 20]);
    s.apply();
    expect(s.player().equipment!.technologyWeaponIds).toEqual([48, null, null, null, null, null, null, null, 20]);
    expect(s.player().inventory.resources.latinum).toBe(9000);
  });
  it.each(Array.from({ length: 9 }, (_, i) => i))('drops slot %i, keeps holes and rejects stale input', index => {
    const ids: (number | null)[] = Array.from({ length: index + 1 }, () => null);
    ids[index] = flags[index]!;
    const s = setup(ids);
    const command = s.intent('drop', flags[index]!, index);
    const before = s.player().inventory.resources;
    s.apply(command);
    expect(s.player().equipment!.technologyWeaponIds).toEqual([]);
    expect(s.player().inventory.resources).toEqual(before);
    const after = s.world();
    s.apply(command);
    expect(s.world()).toBe(after);
  });
  it('retains interior holes, rejects passive drop and excludes flags from load/sale', () => {
    const s = setup([46, 20, 48]);
    s.apply(s.intent('drop', 46, 0));
    expect(s.player().equipment!.technologyWeaponIds).toEqual([null, 20, 48]);
    const before = s.world();
    s.apply(s.intent('drop', 20, 1));
    expect(s.world()).toBe(before);
    s.apply(s.intent('load', 48, 2));
    expect(s.world()).toBe(before);
    s.apply(s.intent('sell', 48, 2));
    expect(s.world()).toBe(before);
    expect(s.view()!.technologyDropIntents.map(i => i?.operation ?? null)).toEqual([null, null, 'drop']);
  });
  it('saves and reloads held flags and rejects noncanonical trailing nulls', () => {
    const s = setup();
    const save = JSON.parse(JSON.stringify(s.store.getState().captureSaveSnapshot()));
    const player = save.world.entities.find((e: { kind: string }) => e.kind === 'player-ship');
    player.equipment.technologyWeaponIds = [46, null, 20, 59];
    s.store.getState().restoreSaveSnapshot(save);
    expect(selectPlayerEntity(s.store.getState().world!).equipment!.technologyWeaponIds).toEqual([46, null, 20, 59]);
    player.equipment.technologyWeaponIds = [46, null];
    expect(() => s.store.getState().restoreSaveSnapshot(save)).toThrow();
  });
});

it('refuses a full technology inventory when no replacement policy is available', () => {
  const s = setup([20, 21, 46, 47, 50, 51, 52, 56, 58]);
  const game = { ...s.game, rules: { ...s.game.rules } };
  delete game.rules.purchaseReplacesTechnology;
  const before = s.world();
  expect(assessEquipment(before, game, 48, 'purchase').refusal).toBe('inventory-full');
  expect(applyEquipmentIntent(before, game, s.store.getState().sessionRevision, s.intent())).toBe(before);
});
it('refuses the negative-adjustment interval that would create a negative balance', () => {
  const s = setup([], 975.5, -49);
  const before = s.world();
  s.apply();
  expect(s.world()).toBe(before);
});
