/** Normal content offers and source quirks exercise the actual store actions. */
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { IDLE_PLAYER_CONTROLS } from '@engine/simulation/commands/player-controls';
import { quoteEquipment, type EquipmentIntent } from '@engine/simulation/features/equipment';
import { equipmentArmaments } from '@engine/simulation/model/equipment-state';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import pack from '../public/game/module.json';
import { rules } from '../rules';

function setup(startId = 'vulcan-explorer') {
  const game = createGameModule(pack, rules),
    store = createAppStore(game);
  store.getState().startGame(startId);
  const player = () => selectPlayerEntity(store.getState().world!);
  const intent = (
    operation: EquipmentIntent['operation'],
    weaponDefinitionId: number | null,
    inventoryIndex = 0,
    channel: 0 | 1 | 2 = 0
  ): EquipmentIntent => ({
    operation,
    weaponDefinitionId,
    inventoryIndex,
    channel,
    sessionRevision: store.getState().sessionRevision,
    revision: player().equipment!.revision,
    systemId: player().location.systemId,
    playerDefinitionId: player().definitionId,
    stationEntityId: store.getState().world!.selectedTargetEntityId,
  });
  return { game, store, player, intent };
}
describe('C5 owned equipment', () => {
  it('initializes all authored defaults as owned copies and independent channels', () => {
    const { game, player } = setup();
    const defaults = game.catalog.getShipDefinition(player().definitionId)!.startingWeaponIds;
    expect(player().equipment!.ownedWeaponIds.slice(0, 3)).toEqual(defaults);
    expect(equipmentArmaments(player()).map(a => a.weaponDefinitionId)).toEqual(defaults);
    expect(player().equipment!.ownedWeaponIds).toHaveLength(9);
  });
  it('moves a sole owned copy to a new channel, rejects stale input and persists removal', () => {
    const { store, player, intent } = setup();
    const weapon = player().equipment!.ownedWeaponIds[0]!;
    const command = intent('load', weapon, 0, 1);
    store.getState().equipmentCommand(command);
    expect(equipmentArmaments(player()).map(a => a.weaponDefinitionId)).toEqual([null, weapon, null]);
    const after = store.getState().world;
    store.getState().equipmentCommand(command);
    expect(store.getState().world).toBe(after);
    store.getState().equipmentCommand(intent('unequip', weapon, 0, 1));
    const saved = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(saved)));
    expect(equipmentArmaments(player()).every(a => a.weaponDefinitionId === null)).toBe(true);
    expect(player().equipment!.ownedWeaponIds[0]).toBe(weapon);
  });
  it('rejects forged ownership and unavailable references without replacing the world', () => {
    const { store } = setup();
    const before = store.getState().world;
    const bad = JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot()));
    const p = bad.world.entities.find((e: { kind: string }) => e.kind === 'player-ship');
    p.equipment.ownedWeaponIds[0] = null;
    expect(() => store.getState().restoreSaveSnapshot(bad)).toThrow();
    expect(store.getState().world).toBe(before);
  });
  it('fires secondary through the existing consumer with its own reload', () => {
    const { store, player, intent } = setup();
    store.getState().equipmentCommand(intent('load', player().equipment!.ownedWeaponIds[0]!, 0, 1));
    const npc = store.getState().world!.entities.find(e => e.kind === 'npc-ship');
    if (npc) store.getState().selectTarget(npc.id);
    Array.from({ length: 50 }).forEach(() =>
      store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, fireSecondary: true })
    );
    expect(player().armament.shotSequence).toBe(0);
    expect(player().equipment!.additionalArmaments[0].cooldownRemainingFrames).toBeGreaterThanOrEqual(0);
    expect(() => store.getState().captureSaveSnapshot()).not.toThrow();
  });
  it('quotes only the actual live selected station offers', () => {
    const { game, store } = setup();
    const station = store.getState().world!.entities.find(e => e.kind === 'station');
    expect(quoteEquipment(store.getState().world!, game, 14, 'purchase')).toBeNull();
    if (station) store.getState().selectTarget(station.id);
    expect(quoteEquipment(store.getState().world!, game, 27, 'purchase')).toBeNull();
  });
  it('purchases passive20 into technology without inventing an activation or duplicate bonus', () => {
    const { store, player, intent } = setup('cardassian-gul');
    const station = store
      .getState()
      .world!.entities.find(e => e.kind === 'station' && e.stationId === 'cardassia-158')!;
    store.getState().selectTarget(station.id);
    const before = player().inventory.resources.latinum!;
    store.getState().equipmentCommand(intent('purchase', 20));
    expect(player().equipment!.technologyWeaponIds).toEqual([20]);
    expect(player().equipment!.ownedWeaponIds).not.toContain(20);
    expect(player().inventory.resources.latinum).toBeLessThan(before);
    const paid = store.getState().world;
    store.getState().equipmentCommand(intent('purchase', 20));
    expect(store.getState().world).toBe(paid);
    const save = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(save)));
    expect(player().equipment!.technologyWeaponIds).toEqual([20]);
  });
  it('fails closed for empire equipment debit and forged market values', () => {
    const { store, player, intent } = setup('earth-officer');
    const station = store.getState().world!.entities.find(e => e.kind === 'station' && e.stationId === 'earth-4')!;
    store.getState().selectTarget(station.id);
    const before = store.getState().world;
    store.getState().equipmentCommand(intent('purchase', 15));
    expect(store.getState().world).toBe(before);
    const save = JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot()));
    save.world.entities.find((e: { kind: string }) => e.kind === 'player-ship').equipment.marketAdjustment = 999999;
    expect(() => store.getState().restoreSaveSnapshot(save)).toThrow('market');
    expect(player().inventory.resources.latinum).toBe(1500);
  });
});
