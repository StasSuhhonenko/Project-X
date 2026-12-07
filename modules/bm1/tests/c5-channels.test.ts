/** Explicit content fixtures exercise every C4 consumer on the third channel.
 * The authored size/loadout/nearby target are test inputs, not ordinary offers. */
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { IDLE_PLAYER_CONTROLS as idle } from '@engine/simulation/commands/player-controls';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import { selectEquipmentView } from '@engine/ui/equipment-view';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { isolatePlayerCombat } from './isolated-player-combat';

const ids = [...Array.from({ length: 19 }, (_, i) => i + 1), 22, 23, 24, 25, 26, 27];
describe('C5 channel consumer batch', () => {
  it('retains ship22 authored default2 despite its purchase-size exception', () => {
    const content = structuredClone(pack),
      vessel = content.content.entityDefinitions.find(e => e.id === 22)!;
    const start = content.starts.find(s => s.id === 'earth-officer')!;
    Object.assign(start.player, {
      entityDefinitionId: 22,
      hull: vessel.maximumHull,
      shields: vessel.maximumShields,
      energy: 5000,
    });
    const game = createGameModule(content, isolatePlayerCombat(rules)),
      store = createAppStore(game);
    store.getState().startGame('earth-officer');
    const saved = store.getState().captureSaveSnapshot(),
      player = selectPlayerEntity(saved.world);
    const npc = saved.world.entities.find(e => e.kind === 'npc-ship')!;
    store.getState().restoreSaveSnapshot({
      ...saved,
      world: {
        ...saved.world,
        entities: saved.world.entities.map(e =>
          e.id === npc.id
            ? {
                ...e,
                location: {
                  ...e.location,
                  position: { x: player.location.position.x + 10, y: player.location.position.y },
                },
              }
            : e
        ),
      },
    });
    store.getState().equipmentCommand(selectEquipmentView(store.getState(), game)!.owned[0]!.loadIntents[1]!);
    store.getState().selectTarget(npc.id);
    Array.from({ length: 30 }).forEach(() => store.getState().advanceWorld(idle));
    store.getState().advanceWorld({ ...idle, fireSecondary: true });
    expect(selectPlayerEntity(store.getState().world!).equipment!.additionalArmaments[0].shotSequence).toBe(1);
  });
  // Weapon26's 800-frame cooldown makes its case simulate 801 Earth ticks with
  // 34 live actors (about 2 ms/tick measured 2026-11-09, matching the C10d
  // per-actor cost), so a loaded parallel run needs more than the default 5 s.
  it.each(ids)(
    'fires and saves weapon%d through channel3 without changing other channel histories',
    id => {
      const content = structuredClone(pack);
      const vessel = content.content.entityDefinitions.find(e => e.id === 6)!;
      vessel.sizeClass = 4;
      vessel.startingWeaponIds = [null, null, id];
      content.starts.find(s => s.id === 'earth-officer')!.player.energy = 5000;
      const game = createGameModule(content, isolatePlayerCombat(rules)),
        store = createAppStore(game);
      store.getState().startGame('earth-officer');
      const snapshot = store.getState().captureSaveSnapshot(),
        player = selectPlayerEntity(snapshot.world);
      const npc = snapshot.world.entities.find(e => e.kind === 'npc-ship')!;
      store.getState().restoreSaveSnapshot({
        ...snapshot,
        world: {
          ...snapshot.world,
          entities: snapshot.world.entities.map(e =>
            e.id === npc.id
              ? {
                  ...e,
                  location: {
                    ...e.location,
                    position: { x: player.location.position.x + 10, y: player.location.position.y },
                  },
                }
              : e
          ),
        },
      });
      store.getState().selectTarget(npc.id);
      const weapon = game.catalog.getWeaponDefinition(id)!;
      Array.from({ length: Math.ceil(weapon.cooldownFrames) + 1 }).forEach(() => store.getState().advanceWorld(idle));
      store.getState().advanceWorld({ ...idle, fireTertiary: true });
      const fired = selectPlayerEntity(store.getState().world!);
      expect(fired.armament.shotSequence).toBe(0);
      expect(fired.equipment!.additionalArmaments[0].shotSequence).toBe(0);
      expect(fired.equipment!.additionalArmaments[1].shotSequence).toBe(1);
      if (id >= 6 && id <= 19) expect(store.getState().world!.projectiles[0]?.weaponDefinitionId).toBe(id);
      if ([23, 24, 25, 26].includes(id)) expect(store.getState().world!.specialEffects[0]?.weaponDefinitionId).toBe(id);
      if (id === 22) expect(fired.specialStatus.cloaked).toBe(true);
      const saved = store.getState().captureSaveSnapshot();
      store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(saved)));
      store.getState().advanceWorld(idle);
      expect(selectPlayerEntity(store.getState().world!).equipment!.additionalArmaments[1].shotSequence).toBe(1);
    },
    30_000
  );
});
