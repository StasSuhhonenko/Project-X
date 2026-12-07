/** Independently authored application proof for saved nonlethal survey devices.
 * All actions use ordinary app operations; hostile save fixtures exercise the
 * external validation boundary without exposing production mutation APIs. */
import { describe, expect, it } from 'vitest';
import data from '../../modules/demo/public/game/module.json';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { sceneAssetPaths } from '../../src/rendering/pixi/scene-asset-paths';
import { IDLE_PLAYER_CONTROLS as idle } from '../../src/simulation/commands/player-controls';
import { removeWorldEntity, selectPlayerEntity } from '../../src/simulation/model/world-state';
import { selectVesselOffers } from '../../src/ui/vessel-purchase-view';
import { withPixi } from '../fixtures/pixi-definition';
import { rules } from '../fixtures/quiet-demo-rules';

const game = createGameModule(data, rules);
function setup(start = 'signal-weaver', module = game) {
  const store = createAppStore(module);
  store.getState().startGame(start);
  // Starts inherit their equipped device's ordinary initial firing cooldown.
  Array.from({ length: 70 }).forEach(() => store.getState().advanceWorld(idle));
  const npc = store.getState().world!.entities.find(entity => entity.kind === 'npc-ship')!;
  return { store, npcId: npc.id };
}
const tick = (store: ReturnType<typeof createAppStore>, count = 1) =>
  Array.from({ length: count }).forEach(() => store.getState().advanceWorld(idle));
const npc = (store: ReturnType<typeof createAppStore>, id: string) => {
  const actor = store.getState().world!.entities.find(entity => entity.id === id);
  if (actor?.kind !== 'npc-ship') throw Error('Missing authored patrol');
  return actor;
};
describe('independent saved special devices across application boundaries', () => {
  it('emits without a target, refreshes a temporary movement hold and retains heading/speed through expiry', () => {
    const { store, npcId } = setup();
    const before = store.getState().world!;
    store.getState().advanceWorld({ ...idle, firePrimary: true });
    const field = store.getState().world!.specialEffects[0]!;
    expect(field).toMatchObject({
      kind: 'pulse',
      ageTicks: 0,
      scalePercent: 40,
      alphaPercent: 100,
      emitterDefinitionId: 5,
    });
    expect(selectPlayerEntity(store.getState().world!).condition.energy).toBe(
      selectPlayerEntity(before).condition.energy - 2
    );
    expect(npc(store, npcId).specialStatus.engineDisabledFrames).toBe(0);
    tick(store, 4);
    const held = npc(store, npcId);
    expect(held.specialStatus.engineDisabledFrames).toBe(12);
    const position = held.location.position,
      speed = held.motion.speedPerFrame;
    tick(store, 3);
    expect(npc(store, npcId).location.position).toEqual(position);
    expect(npc(store, npcId).specialStatus.engineDisabledFrames).toBe(9);
    tick(store);
    expect(npc(store, npcId).specialStatus.engineDisabledFrames).toBe(12);
    expect(npc(store, npcId).motion.speedPerFrame).toBe(speed);
    tick(store, 70);
    expect(store.getState().world!.specialEffects).toHaveLength(0);
    expect(npc(store, npcId).specialStatus.engineDisabledFrames).toBe(0);
    expect(npc(store, npcId).location.position.y).toBeLessThan(position.y);
    expect(npc(store, npcId).condition.hull).toBe(80);
  });
  it('continues active scans and refreshed statuses exactly through a real snapshot round trip', () => {
    const { store } = setup();
    store.getState().advanceWorld({ ...idle, firePrimary: true });
    tick(store, 5);
    const saved = store.getState().captureSaveSnapshot();
    const restored = createAppStore(game);
    restored.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(saved)));
    expect(Object.isFrozen(saved.world.specialEffects[0])).toBe(true);
    Array.from({ length: 35 }).forEach(() => {
      tick(store);
      tick(restored);
      expect(restored.getState().world).toEqual(store.getState().world);
    });
    const before = restored.getState().world;
    [
      (save: any) => {
        save.world.specialEffects[0].ageTicks++;
      },
      (save: any) => {
        save.world.specialEffects[0].policy.engineDisableFrames++;
      },
      (save: any) => {
        save.world.specialEffects[0].effectDefinitionId = 'missing';
      },
      (save: any) => {
        save.world.specialEffects[0].id = save.world.playerEntityId;
      },
      (save: any) => {
        save.world.specialEffects[0].systemId = 1;
      },
      (save: any) => {
        save.world.specialEffects[0].cursor = -1;
      },
      (save: any) => {
        save.world.specialEffects[0].cursor = 0;
      },
      (save: any) => {
        save.world.specialEffects[0].cursor = 2;
      },
      (save: any) => {
        save.world.specialActorSlots.reverse();
      },
      (save: any) => {
        save.world.specialActorSlots.pop();
      },
    ].forEach(corrupt => {
      const input = structuredClone(saved);
      corrupt(input);
      expect(() => restored.getState().restoreSaveSnapshot(input)).toThrow();
      expect(restored.getState().world).toBe(before);
    });
  });
  it('captures launch policy across refit, preloads saved art and rolls local fields back after failed travel', () => {
    const { store } = setup();
    store.getState().advanceWorld({ ...idle, firePrimary: true });
    const emitted = store.getState().world!.specialEffects[0];
    const offer = selectVesselOffers(store.getState(), game).find(offer => offer.intent.vesselDefinitionId === 3)!;
    const refitted = store.getState().purchaseVessel(offer.intent)!;
    store.getState().finishVesselPurchase(refitted);
    expect(refitted.specialEffects[0]).toEqual(emitted);
    expect(selectPlayerEntity(refitted).definitionId).toBe(3);
    expect(sceneAssetPaths(refitted, withPixi(game.definition))).toContain('assets/effects/survey-ring.svg');
    store.getState().restoreSaveSnapshot(store.getState().captureSaveSnapshot());
    store.getState().selectDestination({ destinationSystemId: 1 });
    const before = store.getState().world!,
      arrival = store.getState().travelToSelectedDestination()!;
    expect(arrival.specialEffects).toHaveLength(0);
    store.getState().rollbackFailedTravel(arrival);
    expect(store.getState().world).toBe(before);
    const retry = store.getState().travelToSelectedDestination()!;
    store.getState().finishTravel(retry);
    expect(store.getState().world!.specialEffects).toHaveLength(0);
  });
  it('toggles an authored veil and allows a free disable after energy is exhausted', () => {
    const { store } = setup('veiled-survey');
    store.getState().advanceWorld({ ...idle, firePrimary: true });
    expect(selectPlayerEntity(store.getState().world!).specialStatus.cloaked).toBe(true);
    tick(store, 3);
    const input: any = structuredClone(store.getState().captureSaveSnapshot());
    const player = input.world.entities.find((entity: any) => entity.kind === 'player-ship')!;
    if (player.kind !== 'player-ship') throw Error('Missing player');
    player.condition = { ...player.condition, energy: 0 };
    store.getState().restoreSaveSnapshot(input);
    store.getState().advanceWorld({ ...idle, firePrimary: true });
    expect(selectPlayerEntity(store.getState().world!).specialStatus.cloaked).toBe(false);
    expect(selectPlayerEntity(store.getState().world!).condition.energy).toBe(0);
  });
  it('reveals a cloaked patrol through the authored ring', () => {
    const { store, npcId } = setup();
    const input: any = structuredClone(store.getState().captureSaveSnapshot());
    const actor = input.world.entities.find((entity: any) => entity.id === npcId)!;
    if (actor.kind !== 'npc-ship') throw Error('Missing patrol');
    actor.combat = { ...actor.combat, cloaked: true, opacity: 0 };
    store.getState().restoreSaveSnapshot(input);
    store.getState().advanceWorld({ ...idle, firePrimary: true });
    tick(store, 6);
    expect(npc(store, npcId).combat.cloaked).toBe(false);
  });
  it('blocks an ordinary weapon while a refitted player remains veiled', () => {
    const { store } = setup('veiled-survey');
    store.getState().advanceWorld({ ...idle, firePrimary: true });
    const offer = selectVesselOffers(store.getState(), game).find(offer => offer.intent.vesselDefinitionId === 3)!;
    const refitted = store.getState().purchaseVessel(offer.intent)!;
    store.getState().finishVesselPurchase(refitted);
    tick(store, 4);
    expect(selectPlayerEntity(store.getState().world!).specialStatus.cloaked).toBe(true);
    const station = store.getState().world!.entities.find(entity => entity.kind === 'station' && entity.combat)!;
    store.getState().selectTarget(station.id);
    const before = store.getState().world!;
    store.getState().advanceWorld({ ...idle, firePrimary: true });
    expect(selectPlayerEntity(store.getState().world!).armament.shotSequence).toBe(
      selectPlayerEntity(before).armament.shotSequence
    );
    expect(selectPlayerEntity(store.getState().world!).condition.energy).toBe(
      selectPlayerEntity(before).condition.energy
    );
    expect(store.getState().world!.entities.find(entity => entity.id === station.id)).toEqual(station);
  });
  it('keeps an authored tether target fixed, saves its cadence and expires without retargeting', () => {
    const { store, npcId } = setup('tether-survey');
    store.getState().selectTarget(npcId);
    store.getState().advanceWorld({ ...idle, firePrimary: true });
    tick(store, 2);
    expect(npc(store, npcId).motion.speedPerFrame).toBe(0);
    const snapshot = store.getState().captureSaveSnapshot(),
      restored = createAppStore(game);
    restored.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(snapshot)));
    const futureTarget: any = structuredClone(snapshot);
    futureTarget.world.specialEffects[0].targetEntityId = 'entity-99999';
    const before = restored.getState().world;
    expect(() => restored.getState().restoreSaveSnapshot(futureTarget)).toThrow();
    expect(restored.getState().world).toBe(before);
    Array.from({ length: 10 }).forEach(() => {
      tick(store);
      tick(restored);
      expect(restored.getState().world).toEqual(store.getState().world);
    });
    expect(store.getState().world!.specialEffects).toHaveLength(0);
  });
  it('rejects malformed device policy and roster before publishing an advance', () => {
    expect(() =>
      createGameModule(data, {
        ...rules,
        getSpecialWeapon: id =>
          id === 103
            ? ({ ...rules.getSpecialWeapon!(id)!, kind: 'pulse', policy: { growthPerTick: NaN } } as never)
            : null,
      })
    ).toThrow();
    const invalid = createGameModule(data, { ...rules, selectSpecialEffectSlots: () => ['entity-99999'] });
    const second = setup('signal-weaver', invalid).store;
    second.getState().advanceWorld({ ...idle, firePrimary: true });
    const emitted = second.getState().world;
    expect(() => tick(second)).toThrow();
    expect(second.getState().world).toBe(emitted);
  });
  it('continues a missing-target tether without redirecting it to the next selection', () => {
    const { store, npcId } = setup('tether-survey');
    store.getState().selectTarget(npcId);
    store.getState().advanceWorld({ ...idle, firePrimary: true });
    const snapshot = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot({ ...snapshot, world: removeWorldEntity(snapshot.world, npcId) });
    const station = store.getState().world!.entities.find(entity => entity.kind === 'station')!;
    store.getState().selectTarget(station.id);
    tick(store, 4);
    expect(store.getState().world!.specialEffects[0]).toMatchObject({
      kind: 'tractor',
      targetEntityId: npcId,
      ageTicks: 4,
    });
    store.getState().restoreSaveSnapshot(store.getState().captureSaveSnapshot());
    tick(store, 8);
    expect(store.getState().world!.specialEffects).toHaveLength(0);
  });
});
