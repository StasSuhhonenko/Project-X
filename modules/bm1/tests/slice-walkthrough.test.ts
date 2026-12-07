/** S21 integrated command replay using an explicitly augmented BM1 test start. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { PixiSpatialConfigurationSchema } from '@engine/rendering/pixi/configuration';
import { createStarFieldHistory } from '@engine/rendering/pixi/star-field-history';
import { createTransformHistory } from '@engine/rendering/shared/transform-history';
import { IDLE_PLAYER_CONTROLS } from '@engine/simulation/commands/player-controls';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import spatialData from '../public/game/spatial.json';
import { rules } from '../rules';
import { withSeededRunabout } from './seeded-runabout';

const spatial = PixiSpatialConfigurationSchema.parse(spatialData);

const staged = withSeededRunabout(JSON.parse(readFileSync('modules/bm1/public/game/module.json', 'utf8')));

/**
 * No normal BM1 start combines damage, an encounter and the Earth-to-Vulcan
 * reserve. Only this test fixture adjusts initial durability/fuel; all runtime
 * commands, rules, definitions and save validation are the shipped BM1 paths.
 */
function walkthroughModule() {
  const authored = structuredClone(staged);
  authored.starts[0].player.hull = 10;
  authored.starts[0].player.shields = 20;
  authored.starts[0].player.resources.antimatter = 10;
  return createGameModule(authored, rules);
}

describe('BM1 complete-slice command walkthrough', () => {
  it('flies, fights, repairs, trades, travels and continues identically after JSON restore', () => {
    const gameModule = walkthroughModule();
    const uninterrupted = createAppStore(gameModule);
    uninterrupted.getState().startGame('earth-officer');
    const initial = uninterrupted.getState().world!;
    const initialPlayer = selectPlayerEntity(initial);

    uninterrupted.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, accelerate: true });
    expect(selectPlayerEntity(uninterrupted.getState().world!).location.position).not.toEqual(
      initialPlayer.location.position
    );
    Array.from({ length: 7 }).forEach(() => uninterrupted.getState().advanceWorld(IDLE_PLAYER_CONTROLS));

    const merchant = uninterrupted.getState().world!.entities.find(entity => entity.kind === 'npc-ship')!;
    uninterrupted.getState().selectTarget(merchant.id);
    uninterrupted.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true });
    const afterShot = uninterrupted.getState().world!;
    expect(selectPlayerEntity(afterShot).armament.shotSequence).toBe(1);
    expect(afterShot.entities.find(entity => entity.id === merchant.id && entity.kind === 'npc-ship')).toMatchObject({
      condition: { shields: 47 },
    });

    uninterrupted.getState().beginRepair();
    expect(selectPlayerEntity(uninterrupted.getState().world!).condition.repairing).toBe(true);
    // C10b: the merchant retaliates once during this repair. Preserve the
    // complete-repair assertion; one more source repair tick restores its hit.
    Array.from({ length: 7 }).forEach(() => uninterrupted.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
    const repaired = selectPlayerEntity(uninterrupted.getState().world!);
    expect(repaired.condition).toMatchObject({ hull: 30, shields: 50, repairing: false });
    expect(repaired.inventory.resources.latinum).toBe(1475);

    uninterrupted.getState().purchaseCargo(1);
    const traded = selectPlayerEntity(uninterrupted.getState().world!);
    expect(traded.inventory.cargo.find(pod => pod.goodsId === 'medical-supplies')?.tons).toBe(1);
    expect(traded.inventory.resources.latinum).toBe(1472);

    uninterrupted.getState().selectDestination({ destinationSystemId: 12 });
    const departureWorld = uninterrupted.getState().world!;
    const beforeDeparture = selectPlayerEntity(departureWorld);
    const departureTransforms = createTransformHistory(departureWorld);
    const departureStars = createStarFieldHistory(spatial.starField!, gameModule.definition.viewport, departureWorld);
    const arrival = uninterrupted.getState().travelToSelectedDestination();
    expect(arrival).not.toBeNull();
    uninterrupted.getState().finishTravel(arrival!);
    const arrived = selectPlayerEntity(uninterrupted.getState().world!);
    expect(arrived.location.systemId).toBe(12);
    expect(arrived.inventory.resources.antimatter!).toBeLessThan(beforeDeparture.inventory.resources.antimatter!);
    expect(arrived.inventory.cargo.find(pod => pod.goodsId === 'medical-supplies')?.tons).toBe(1);
    departureTransforms.advance(arrival!);
    departureStars.advance(arrival!);
    [0, 0.5, 1].forEach(alpha => {
      expect(departureTransforms.sample(arrival!.playerEntityId, alpha)).toMatchObject({
        ...arrived.location.position,
        rotationDegrees: arrived.location.rotationDegrees,
      });
      expect(departureStars.sample(alpha)).toEqual(departureStars.sample(1));
    });

    const saved = JSON.parse(JSON.stringify(uninterrupted.getState().captureSaveSnapshot()));
    const resumed = createAppStore(gameModule);
    resumed.getState().restoreSaveSnapshot(saved);
    expect(resumed.getState().world).toEqual(uninterrupted.getState().world);
    expect(resumed.getState().sessionRevision).toBe(1);
    [uninterrupted, resumed].forEach(store => {
      Array.from({ length: 12 }, (_, tick) => tick).forEach(tick =>
        store.getState().advanceWorld({
          ...IDLE_PLAYER_CONTROLS,
          accelerate: tick < 2,
        })
      );
    });
    expect(resumed.getState().world).toEqual(uninterrupted.getState().world);
    expect(selectPlayerEntity(resumed.getState().world!).inventory.resources.antimatter).toBe(
      arrived.inventory.resources.antimatter
    );

    // A restore replaces the current presentation history at every display
    // fraction, so no pre-restore transform or star field leaks into the scene.
    const beforeRestore = resumed.getState().world!;
    const transforms = createTransformHistory(beforeRestore);
    const stars = createStarFieldHistory(spatial.starField!, gameModule.definition.viewport, beforeRestore);
    resumed.getState().restoreSaveSnapshot(saved);
    const restored = resumed.getState().world!;
    transforms.advance(restored);
    stars.advance(restored);
    const restoredPlayer = selectPlayerEntity(restored);
    [0, 0.5, 1].forEach(alpha => {
      expect(transforms.sample(restored.playerEntityId, alpha)).toMatchObject({
        ...restoredPlayer.location.position,
        rotationDegrees: restoredPlayer.location.rotationDegrees,
      });
      expect(stars.sample(alpha)).toEqual(stars.sample(1));
    });
  });
});
