/** Source-profile parameterization and ordinary Klingon command integration. */
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { PixiSpatialConfigurationSchema } from '@engine/rendering/pixi/configuration';
import { IDLE_PLAYER_CONTROLS as idle } from '@engine/simulation/commands/player-controls';
import { ProjectileStateSchema } from '@engine/simulation/model/projectile-state';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import pack from '../../public/game/module.json';
import spatialData from '../../public/game/spatial.json';
import { rules } from '../../rules';
import { isolatePlayerCombat } from '../../tests/isolated-player-combat';
import { advanceProjectileMotion, getProjectileFlight } from './projectile-rules';

const spatial = PixiSpatialConfigurationSchema.parse(spatialData);

const game = createGameModule(pack, isolatePlayerCombat(rules));
describe('Ordinary projectile flight profiles', () => {
  it.each(Array.from({ length: 14 }, (_, index) => index + 6))(
    'has one validated source flight/visual for weapon%d and advances on consecutive ticks',
    id => {
      const definition = getProjectileFlight(id)!;
      expect(definition).not.toBeNull();
      expect(spatial.visuals.weaponProjectiles.some(visual => visual.weaponDefinitionId === id)).toBe(true);
      const p = ProjectileStateSchema.parse({
        id: 'entity-99',
        emitterEntityId: 'entity-1',
        emitterDefinitionId: 39,
        weaponDefinitionId: id,
        targetEntityId: null,
        systemId: 43,
        position: { x: 0, y: 0 },
        rotationDegrees: 0,
        launchSpeedPerFrame: 4,
        spawnedTick: 1,
        ageTicks: 1,
        impactAgeTicks: null,
      });
      const lead = advanceProjectileMotion({ projectile: p, definition, targetPosition: null });
      expect(lead.position.y).toBe(-(definition.speedPerFrame + 4));
      const next = advanceProjectileMotion({
        projectile: { ...p, ...lead, ageTicks: 2 },
        definition,
        targetPosition: null,
      });
      expect(next.position.y).toBe(-2 * (definition.speedPerFrame + 4));
      expect(definition.moveEveryTicks).toBe(1);
    }
  );
  it('fires the ordinary Klingon primary without a target and saves its autonomous projectile', () => {
    const store = createAppStore(game);
    store.getState().startGame('klingon-warrior');
    Array.from({ length: 30 }).forEach(() => store.getState().advanceWorld(idle));
    const before = store.getState().world!,
      player = selectPlayerEntity(before);
    store.getState().advanceWorld({ ...idle, firePrimary: true });
    const fired = store.getState().world!;
    expect(fired.projectiles).toHaveLength(1);
    expect(fired.projectiles[0]).toMatchObject({
      weaponDefinitionId: 7,
      targetEntityId: null,
      rotationDegrees: player.location.rotationDegrees,
    });
    expect(selectPlayerEntity(fired).condition.energy).toBeLessThan(player.condition.energy);
    store.getState().restoreSaveSnapshot(store.getState().captureSaveSnapshot());
    store.getState().advanceWorld(idle);
    expect(store.getState().world!.projectiles[0]?.position.y).toBeLessThan(0);
  });
  it('matches the isolated original cannon trajectory and removes it at the source cutoff after save/reload', () => {
    const store = createAppStore(game);
    store.getState().startGame('klingon-warrior');
    Array.from({ length: 30 }).forEach(() => store.getState().advanceWorld(idle));
    store.getState().advanceWorld({ ...idle, firePrimary: true });
    const origin = store.getState().world!.projectiles[0]!.position;
    store.getState().advanceWorld(idle);
    expect(store.getState().world!.projectiles[0]?.position.y).toBe(origin.y - 30);
    store.getState().restoreSaveSnapshot(store.getState().captureSaveSnapshot());
    store.getState().advanceWorld(idle);
    expect(store.getState().world!.projectiles[0]?.position.y).toBe(origin.y - 60);
    Array.from({ length: 78 }).forEach(() => store.getState().advanceWorld(idle));
    expect(store.getState().world!.projectiles[0]?.position.y).toBe(origin.y - 2400);
    store.getState().advanceWorld(idle);
    expect(store.getState().world!.projectiles).toHaveLength(0);
  });
  it('uses Flash signed rotation after full turns while keeping the visual angle continuous', () => {
    const definition = getProjectileFlight(15)!;
    const projectile = ProjectileStateSchema.parse({
      id: 'entity-99',
      emitterEntityId: 'entity-1',
      emitterDefinitionId: 39,
      weaponDefinitionId: 15,
      targetEntityId: 'entity-2',
      systemId: 43,
      position: { x: 0, y: 0 },
      rotationDegrees: 720,
      launchSpeedPerFrame: 0,
      spawnedTick: 1,
      ageTicks: 1,
      impactAgeTicks: null,
    });
    const moved = advanceProjectileMotion({ projectile, definition, targetPosition: { x: 100, y: 0 } });
    expect(moved.rotationDegrees).toBe(723);
  });
});
