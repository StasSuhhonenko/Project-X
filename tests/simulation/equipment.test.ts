/** Independent content proves copy ownership, ordered channels and atomic errors. */
import { describe, expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import type { GameRules } from '../../src/simulation/contracts/game-rules';
import { equipmentArmaments } from '../../src/simulation/model/equipment-state';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { selectEquipmentView } from '../../src/ui/equipment-view';
import { selectVesselOffers } from '../../src/ui/vessel-purchase-view';

function setup(defaults: (number | null)[] = [102, 102, 102], energy = 20, overrides: Partial<GameRules> = {}) {
  const content = structuredClone(demo);
  content.content.entityDefinitions.find(d => d.id === 4)!.startingWeaponIds = defaults;
  content.starts.find(s => s.id === 'courier')!.player.energy = energy;
  const game = createGameModule(content, {
    ...rules,
    evaluatePrimaryFire: ({ weapon }) => ({ cooldownFramesBeforeEndOfTick: weapon.cooldownFrames }),
    ...overrides,
  });
  const store = createAppStore(game);
  store.getState().startGame('courier');
  const player = () => selectPlayerEntity(store.getState().world!);
  const view = () => selectEquipmentView(store.getState(), game)!;
  const idle = () => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
  Array.from({ length: 100 }).forEach(idle);
  store.getState().selectTarget(store.getState().world!.entities.find(e => e.kind === 'station')!.id);
  return { game, store, player, view, idle };
}
describe('equipment and ordered firing channels', () => {
  it('spends shared energy in channel order with separate reloads and one tick', () => {
    const { store, player } = setup([102, 102, 102], 4);
    const before = store.getState().world!;
    store
      .getState()
      .advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true, fireSecondary: true, fireTertiary: true });
    const after = store.getState().world!;
    expect(after.tick).toBe(before.tick + 1);
    expect(equipmentArmaments(player()).map(a => a.shotSequence)).toEqual([1, 0, 0]);
    expect(player().condition.energy).toBe(1);
    expect(after.projectiles).toHaveLength(1);
    expect(after.projectiles[0]!.ageTicks).toBe(0);
    expect(() => store.getState().captureSaveSnapshot()).not.toThrow();
  });
  it('allocates three projectiles once and preserves independent histories through reload', () => {
    const { store, player } = setup();
    const next = store.getState().world!.nextEntitySequence;
    store
      .getState()
      .advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true, fireSecondary: true, fireTertiary: true });
    expect(store.getState().world!.projectiles.map(p => p.id)).toEqual([0, 1, 2].map(i => `entity-${next + i}`));
    expect(equipmentArmaments(player()).map(a => a.shotSequence)).toEqual([1, 1, 1]);
    const save = JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot()));
    store.getState().restoreSaveSnapshot(save);
    const energy = player().condition.energy;
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(player().condition.energy).toBe(energy);
    expect(equipmentArmaments(player()).map(a => a.shotSequence)).toEqual([1, 1, 1]);
  });
  it('moves one of two copies only after both copies are loaded', () => {
    const { store, player, view } = setup([102, 102, null]);
    store.getState().equipmentCommand(view().owned[0]!.loadIntents[2]!);
    expect(equipmentArmaments(player()).map(a => a.weaponDefinitionId)).toEqual([null, 102, 102]);
    expect(player().equipment!.ownedWeaponIds.filter(id => id === 102)).toHaveLength(2);
    expect(Object.isFrozen(view().owned[0]!.loadIntents)).toBe(true);
  });
  it('clears matching channels on sale while captured projectiles survive', () => {
    const { store, player, view } = setup([102, 102, null]);
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, fireSecondary: true });
    const projectile = store.getState().world!.projectiles[0];
    const balance = player().inventory.resources.credits!;
    const sale = view().owned[0]!.sellIntent!;
    store.getState().equipmentCommand(sale);
    expect(equipmentArmaments(player()).every(a => a.weaponDefinitionId === null)).toBe(true);
    expect(player().equipment!.ownedWeaponIds.filter(id => id === 102)).toHaveLength(1);
    expect(player().inventory.resources.credits).toBe(balance + 2);
    expect(store.getState().world!.projectiles[0]).toEqual(projectile);
    const after = store.getState().world;
    store.getState().equipmentCommand(sale);
    expect(store.getState().world).toBe(after);
    expect(() => store.getState().captureSaveSnapshot()).not.toThrow();
  });
  it('applies cloak changes before subsequent channels and allows a free disable', () => {
    const { store, player } = setup([104, 102, 104], 4);
    store
      .getState()
      .advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true, fireSecondary: true, fireTertiary: true });
    expect(equipmentArmaments(player()).map(a => a.shotSequence)).toEqual([1, 0, 1]);
    expect(player().specialStatus.cloaked).toBe(false);
    expect(player().condition.energy).toBe(2);
  });
  it('allocates two saved special fields with no repeated payment on restore', () => {
    const { store, player } = setup([103, 103, null]);
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true, fireSecondary: true });
    const saved = store.getState().captureSaveSnapshot();
    expect(saved.world.specialEffects).toHaveLength(2);
    expect(new Set(saved.world.specialEffects.map(e => e.id)).size).toBe(2);
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(saved)));
    expect(player().condition.energy).toBe(16);
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(player().condition.energy).toBe(16);
    expect(store.getState().world!.specialEffects).toHaveLength(2);
  });
  it('retains the complete old world if a later channel policy fails', () => {
    let broken = false;
    const { store } = setup([102, 103, null], 20, {
      evaluatePrimaryFire: ({ weapon }) => {
        if (broken && weapon.id === 103) throw Error('broken device');
        return { cooldownFramesBeforeEndOfTick: weapon.cooldownFrames };
      },
    });
    broken = true;
    const before = store.getState().world;
    expect(() =>
      store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true, fireSecondary: true })
    ).toThrow('broken device');
    expect(store.getState().world).toBe(before);
    expect(store.getState().world!.projectiles).toHaveLength(0);
  });
  it('buys the selected station offer once and refuses a full inventory', () => {
    const { store, player, view } = setup();
    const station = store.getState().world!.entities.find(e => e.kind === 'station')!;
    store.getState().selectTarget(station.id);
    const purchase = view().offers[0]!.intent!;
    const before = player().inventory.resources.credits!;
    store.getState().equipmentCommand(purchase);
    expect(player().inventory.resources.credits).toBe(before - 3);
    expect(player().equipment!.ownedWeaponIds.every(id => id === 102)).toBe(true);
    expect(view().offers[0]!.intent).toBeNull();
    const full = store.getState().world;
    store.getState().equipmentCommand({ ...purchase, revision: player().equipment!.revision });
    expect(store.getState().world).toBe(full);
  });
  it('resets ownership on refit, retains emitted fields and rolls back failed readiness exactly', () => {
    const { game, store, player } = setup([103, 103, null]);
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, fireSecondary: true });
    const offer = selectVesselOffers(store.getState(), game).find(offer => offer.intent.vesselDefinitionId === 3)!;
    const before = store.getState().world!;
    const replacement = store.getState().purchaseVessel(offer.intent)!;
    expect(player().equipment!.ownedWeaponIds).toEqual([101, null, null, null]);
    expect(replacement.specialEffects).toEqual(before.specialEffects);
    store.getState().rollbackVesselPurchase(replacement);
    expect(store.getState().world).toBe(before);
    const committed = store.getState().purchaseVessel(offer.intent)!;
    store.getState().finishVesselPurchase(committed);
    expect(() => store.getState().captureSaveSnapshot()).not.toThrow();
    expect(committed.specialEffects[0]!.emitterDefinitionId).toBe(4);
  });
  it('keeps equipment across travel and rejects retained origin intents after arrival', () => {
    const { store, player, view } = setup([102, null, null]);
    const retained = view().owned[0]!.loadIntents[2]!;
    store.getState().selectDestination({ destinationSystemId: 1 });
    const before = store.getState().world!;
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(arrival).not.toBeNull();
    expect(player().equipment).toEqual(selectPlayerEntity(before).equipment);
    store.getState().rollbackFailedTravel(arrival);
    expect(store.getState().world).toBe(before);
    const committed = store.getState().travelToSelectedDestination()!;
    store.getState().finishTravel(committed);
    store.getState().equipmentCommand(retained);
    expect(store.getState().world).toBe(committed);
    expect(() => store.getState().captureSaveSnapshot()).not.toThrow();
  });
});
