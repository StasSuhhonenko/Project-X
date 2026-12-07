/** Independently authored projectile integration: delayed impacts, lifecycle,
 * exact save continuation, old-emitter ownership and transactional failures. */
import { describe, expect, it } from 'vitest';
import data from '../../modules/demo/public/game/module.json';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { sceneAssetPaths } from '../../src/rendering/pixi/scene-asset-paths';
import { IDLE_PLAYER_CONTROLS as idle } from '../../src/simulation/commands/player-controls';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { selectVesselOffers } from '../../src/ui/vessel-purchase-view';
import { withPixi } from '../fixtures/pixi-definition';
import { rules } from '../fixtures/quiet-demo-rules';

const game = createGameModule(data, rules);
function setup(module = game) {
  const store = createAppStore(module);
  store.getState().startGame('courier');
  const target = store.getState().world!.entities.find(entity => entity.kind === 'station' && entity.combat)!;
  store.getState().selectTarget(target.id);
  Array.from({ length: 18 }).forEach(() => store.getState().advanceWorld(idle));
  return { store, targetId: target.id };
}
function toImpact(store: ReturnType<typeof createAppStore>) {
  // Sequential fixed steps deliberately stop at the first authoritative latch.
  for (let step = 0; step < 65; step += 1) {
    if (store.getState().world!.projectiles[0]?.impactAgeTicks === 0) return;
    store.getState().advanceWorld(idle);
  }
  throw Error('The authored marker never reached its target.');
}
const strength = (store: ReturnType<typeof createAppStore>, id: string) => {
  const target = store.getState().world!.entities.find(e => e.id === id);
  return target?.kind === 'station' ? target.combat!.strength : null;
};
describe('player projectiles across application boundaries', () => {
  it('charges/allocates at emission, delays impact, settles once and expires', () => {
    const { store, targetId } = setup();
    const before = store.getState().world!;
    const initial = strength(store, targetId)!;
    store.getState().advanceWorld({ ...idle, firePrimary: true });
    const emitted = store.getState().world!;
    expect(emitted.projectiles).toHaveLength(1);
    expect(emitted.projectiles[0]).toMatchObject({
      id: `entity-${before.nextEntitySequence}`,
      ageTicks: 0,
      impactAgeTicks: null,
      weaponDefinitionId: 102,
    });
    expect(emitted.nextEntitySequence).toBe(before.nextEntitySequence + 1);
    expect(selectPlayerEntity(emitted).condition.energy).toBe(selectPlayerEntity(before).condition.energy - 3);
    expect(strength(store, targetId)).toBe(initial);
    toImpact(store);
    expect(strength(store, targetId)).toBe(initial);
    store.getState().advanceWorld(idle);
    expect(strength(store, targetId)).toBe(initial);
    store.getState().advanceWorld(idle);
    expect(strength(store, targetId)).toBe(initial - 7);
    Array.from({ length: 10 }).forEach(() => store.getState().advanceWorld(idle));
    expect(strength(store, targetId)).toBe(initial - 7);
    expect(store.getState().world!.projectiles).toHaveLength(0);
  });
  it.each(['flight', 'pending-impact'] as const)(
    'continues exactly after a %s save and refuses corrupt restore atomically',
    phase => {
      const { store } = setup();
      store.getState().advanceWorld({ ...idle, firePrimary: true });
      if (phase === 'pending-impact') toImpact(store);
      const saved = store.getState().captureSaveSnapshot();
      expect(Object.isFrozen(saved.world.projectiles[0]?.position)).toBe(true);
      const restored = createAppStore(game);
      restored.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(saved)));
      Array.from({ length: 30 }).forEach(() => {
        store.getState().advanceWorld(idle);
        restored.getState().advanceWorld(idle);
        expect(restored.getState().world).toEqual(store.getState().world);
      });
      const before = restored.getState().world;
      const corruptions = [
        (save: any) => {
          save.world.projectiles[0].id = save.world.playerEntityId;
        },
        (save: any) => {
          save.world.projectiles[0].weaponDefinitionId = 101;
        },
        (save: any) => {
          save.world.projectiles[0].ageTicks += 1;
        },
        (save: any) => {
          save.world.projectiles[0].systemId = 2;
        },
        (save: any) => {
          save.world.projectiles[0].impactAgeTicks = 200;
        },
        (save: any) => {
          save.saveSchemaVersion = 5;
        },
      ];
      corruptions.forEach(corrupt => {
        const input = structuredClone(saved);
        corrupt(input);
        expect(() => restored.getState().restoreSaveSnapshot(input)).toThrow();
        expect(restored.getState().world).toBe(before);
      });
    }
  );
  it('retains launch equipment through a refit and preloads its saved projectile image', () => {
    const { store, targetId } = setup();
    store.getState().advanceWorld({ ...idle, firePrimary: true });
    const offer = selectVesselOffers(store.getState(), game).find(offer => offer.intent.vesselDefinitionId === 3)!;
    const replacement = store.getState().purchaseVessel(offer.intent)!;
    expect(replacement).not.toBeNull();
    store.getState().finishVesselPurchase(replacement);
    expect(selectPlayerEntity(replacement).armament.weaponDefinitionId).toBe(101);
    expect(replacement.projectiles[0]?.emitterDefinitionId).toBe(4);
    expect(sceneAssetPaths(replacement, withPixi(game.definition))).toContain('assets/effects/marker-bolt.svg');
    store.getState().restoreSaveSnapshot(store.getState().captureSaveSnapshot());
    toImpact(store);
    store.getState().advanceWorld(idle);
    store.getState().advanceWorld(idle);
    expect(strength(store, targetId)).toBe(6);
  });
  it('clears local shots on departure and restores them exactly on failed arrival', () => {
    const { store } = setup();
    store.getState().advanceWorld({ ...idle, firePrimary: true });
    store.getState().selectDestination({ destinationSystemId: 1 });
    const before = store.getState().world!,
      arrival = store.getState().travelToSelectedDestination()!;
    expect(arrival).not.toBeNull();
    expect(arrival.projectiles).toHaveLength(0);
    store.getState().rollbackFailedTravel(arrival);
    expect(store.getState().world).toBe(before);
    expect(store.getState().world!.projectiles).toHaveLength(1);
    const retry = store.getState().travelToSelectedDestination()!;
    store.getState().finishTravel(retry);
    store.getState().restoreSaveSnapshot(store.getState().captureSaveSnapshot());
    expect(store.getState().world!.projectiles).toHaveLength(0);
  });
  it('rejects malformed flight motion before publishing the tick', () => {
    const bad = createGameModule(data, {
      ...rules,
      advanceProjectileMotion: () => ({ position: { x: NaN, y: 0 }, rotationDegrees: 0 }),
    });
    const { store } = setup(bad);
    store.getState().advanceWorld({ ...idle, firePrimary: true });
    const before = store.getState().world;
    expect(() => store.getState().advanceWorld(idle)).toThrow();
    expect(store.getState().world).toBe(before);
  });
  it('settles a lethal delayed hit once and leaves later stale shots harmless', () => {
    const pack = structuredClone(data);
    const weapon = pack.content.weaponDefinitions.find(weapon => weapon.id === 102)!;
    weapon.cooldownFrames = 0;
    weapon.baseDamage = 20;
    const lethal = createGameModule(pack, rules),
      { store, targetId } = setup(lethal);
    store.getState().advanceWorld({ ...idle, firePrimary: true });
    store.getState().advanceWorld({ ...idle, firePrimary: true });
    Array.from({ length: 30 }).forEach(() => store.getState().advanceWorld(idle));
    expect(strength(store, targetId)).toBeNull();
    expect(store.getState().world!.entities.filter(e => e.kind === 'npc-ship')).toHaveLength(2);
    expect(store.getState().world!.lifecycle.activeStationVisit?.settledStationRecordIds).toHaveLength(1);
    store.getState().restoreSaveSnapshot(store.getState().captureSaveSnapshot());
  });
  it('rolls back the complete pending-impact tick when lifecycle settlement rejects an effect', () => {
    const pack = structuredClone(data);
    pack.content.weaponDefinitions.find(weapon => weapon.id === 102)!.baseDamage = 20;
    const bad = createGameModule(pack, {
      ...rules,
      resolveLifecycleHit: context => ({
        ...rules.resolveLifecycleHit!(context)!,
        spawns: [
          {
            definitionId: 999999,
            position: { x: 0, y: 0 },
            rotationDegrees: 0,
            targetEntityId: null,
            governmentId: 1,
            raceId: 1,
            name: 'Invalid',
          },
        ],
      }),
    });
    const { store } = setup(bad);
    store.getState().advanceWorld({ ...idle, firePrimary: true });
    toImpact(store);
    store.getState().advanceWorld(idle);
    const before = store.getState().world;
    expect(() => store.getState().advanceWorld(idle)).toThrow();
    expect(store.getState().world).toBe(before);
    expect(store.getState().world!.projectiles[0]?.impactAgeTicks).toBe(1);
  });
});
