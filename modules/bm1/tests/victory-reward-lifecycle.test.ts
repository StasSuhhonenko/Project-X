import { access } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createVesselPurchaseLifecycle } from '@engine/app/vessel-purchase-lifecycle';
import { createGameModule } from '@engine/content/game-module';
import { assignSystemGovernments, selectSystemGovernments } from '@engine/features/governments/governments';
import { createSaveSnapshot } from '@engine/persistence/save-snapshot';
import { createPixiSceneDefinition } from '@engine/rendering/pixi/configuration';
import { sceneAssetPaths } from '@engine/rendering/pixi/scene-asset-paths';
import { parseWorldState, selectPlayerEntity } from '@engine/simulation/model/world-state';
import pack from '../public/game/module.json';
import spatial from '../public/game/spatial.json';
import { rules } from '../rules';
import { playerHull, playerHullAsset } from '../shell/artwork/player-hull-art';
import { surfaceOverlap } from '../world/planet-overlap';

const game = createGameModule(pack, rules);
const scene = createPixiSceneDefinition(game.definition, spatial);

describe('BM1 Transport reward integration', () => {
  it.each([
    [1, 60],
    [2, 61],
    [3, 62],
    [5, 63],
    [6, 64],
    [13, 65],
    [16, 66],
  ])(
    'claims a colony for winner %s, prepares hull %s, acknowledges and reloads it with surface reach',
    async (governmentId, hullId) => {
      const store = createAppStore(game);
      store.getState().startGame('earth-officer');
      store.getState().setPowerAllocation({ channelId: 'reserves', percent: 100 });
      const initial = store.getState().world!;
      const player = selectPlayerEntity(initial);
      const planet = initial.entities.find(entity => entity.kind === 'planet')!;
      const world = assignSystemGovernments(
        parseWorldState({
          ...initial,
          selectedTargetEntityId: null,
          production: { ...initial.production!, population: [{ systemId: 1, populationBillions: 0 }] },
          lifecycle: {
            ...initial.lifecycle,
            systemStrength: initial.lifecycle.systemStrength.map(row =>
              row.systemId === 1 ? { ...row, value: 0 } : row
            ),
          },
          progression: {
            ...initial.progression!,
            experience: { ...initial.progression!.experience, 'away-team': 100 },
          },
          entities: initial.entities.map(entity =>
            entity.id !== player.id
              ? entity
              : {
                  ...player,
                  location: { ...player.location, position: planet.location.position },
                  motion: { speedPerFrame: 0, flightMode: 'impulse' },
                  equipment: { ...player.equipment!, technologyWeaponIds: [] },
                }
          ),
        }),
        game,
        Array.from({ length: 46 }, (_, index) => ({ systemId: index + 2, governmentId }))
      );
      store.getState().restoreSaveSnapshot(createSaveSnapshot(world, 'earth-officer', game));
      let prepared!: () => void;
      const artReady = new Promise<void>(resolve => {
        prepared = resolve;
      });
      const load = vi.fn(async (preview: typeof world) => {
        expect(selectPlayerEntity(preview).definitionId).toBe(hullId);
        const hull = playerHull(hullId)!;
        expect(hull).toBeDefined();
        const paths = sceneAssetPaths(preview, scene);
        expect(paths).toContain(playerHullAsset(hull).replace('/game/', ''));
        await Promise.all(paths.map(path => access(new URL(`../public/game/${path}`, import.meta.url))));
        await artReady;
      });
      const lifecycle = createVesselPurchaseLifecycle(store, game, vi.fn(), load);
      expect(lifecycle.transport()).toBe(true);
      expect(store.getState().world).toEqual(world);
      prepared();
      // Wait for the real preflight, including filesystem asset resolution.
      await vi.waitFor(() => expect(lifecycle.pausesWorld()).toBe(true));
      expect(load).toHaveBeenCalledOnce();
      expect(world.powerAllocation?.reserves).toBe(100);
      expect(store.getState().world!.powerAllocation)
        .toEqual({ reserves: 50, engines: 50, weapons: 50, shields: 50 });
      expect(store.getState().world!.governmentVictory).toEqual({ governmentId });
      expect(
        selectSystemGovernments(
          store.getState().world!,
          game.definition.systems.find(system => system.id === 1)!
        ).governmentId
      ).toBe(16);
      lifecycle.onViewReady(hullId);
      expect(lifecycle.isBusy()).toBe(false);
      const save = createSaveSnapshot(store.getState().world!, 'earth-officer', game);
      store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(save)));
      const restored = store.getState().world!;
      expect(restored).toEqual(save.world);
      const awarded = selectPlayerEntity(restored);
      expect(awarded.definitionId).toBe(hullId);
      expect(
        surfaceOverlap(
          game.definition.systems.find(system => system.id === 1)!,
          awarded.definitionId,
          awarded.location.position,
          planet.location.position,
          restored.cameraZoom,
          awarded.location.rotationDegrees
        )
      ).toBe(true);
      lifecycle.dispose();
    }
  );
});
