import { expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { IDLE_PLAYER_CONTROLS as idle } from '@engine/simulation/commands/player-controls';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import { countWorldParses, expectGoldenWorld } from '../../../tests/fixtures/golden-replay';
import definition from '../public/game/module.json';
import { rules } from '../rules';
import { nonEncounterNpcs } from './population';
import { withSeededRunabout } from './seeded-runabout';

it('replays a cargo purchase, NPC death and Vulcan travel from a fixed Earth start', () => {
  const authored = withSeededRunabout(definition);
  const start = authored.starts.find(candidate => candidate.id === 'earth-officer')!;
  // Give the Earth Officer fixture enough fuel for Vulcan.
  start.player.resources.antimatter = 10;
  const store = createAppStore(createGameModule(authored, rules), { sessionSeed: () => 165 });
  const parses = countWorldParses(() => {
    store.getState().startGame(start.id);
    const initial = store.getState().world!;
    const runabout = nonEncounterNpcs(initial).find(actor => actor.tradeOffer?.goodsId === 'medical-supplies')!;
    store.getState().selectTarget(runabout.id);
    store.getState().purchaseCargo(1);
    expect(selectPlayerEntity(store.getState().world!).inventory.cargo).toEqual([
      { slot: 0, goodsId: 'medical-supplies', tons: 1 },
    ]);

    Array.from({ length: 8 }).forEach(() => store.getState().advanceWorld(idle));
    const saved = store.getState().captureSaveSnapshot();
    // Start the exchange with a hostile, damaged NPC so the first charged shot settles a death.
    store.getState().restoreSaveSnapshot({
      ...saved,
      world: {
        ...saved.world,
        entities: saved.world.entities.map(entity =>
          entity.kind === 'npc-ship' && entity.id === runabout.id
            ? {
                ...entity,
                condition: { hull: 1, shields: 0 },
                combat: { ...entity.combat, alert: 'combat' },
                navigation: { ...entity.navigation, targetEntityId: saved.world.playerEntityId },
              }
            : entity
        ),
      },
    });
    store.getState().selectTarget(runabout.id);
    store.getState().advanceWorld({ ...idle, firePrimary: true });
    const afterCombat = store.getState().world!;
    expect(afterCombat.actorDeathEvents).toContainEqual(
      expect.objectContaining({ actorEntityId: runabout.id, kind: 'npc-ship' })
    );
    expect(afterCombat.entities.some(entity => entity.id === runabout.id)).toBe(false);
    const player = selectPlayerEntity(afterCombat);
    expect(player.armament).toMatchObject({
      resolvedShotSequence: 1,
      lastAcceptedShot: { targetEntityId: runabout.id, tick: afterCombat.tick },
    });
    expect(player.condition.hull).toBeGreaterThan(0);

    store.getState().selectDestination({ destinationSystemId: 12 });
    const arrival = store.getState().travelToSelectedDestination();
    expect(arrival).not.toBeNull();
    store.getState().finishTravel(arrival!);
    expect(selectPlayerEntity(store.getState().world!).location.systemId).toBe(12);

    const flight = [
      { ticks: 16, controls: { ...idle, accelerate: true } },
      { ticks: 10, controls: { ...idle, turnRight: true } },
      { ticks: 12, controls: { ...idle, decelerate: true } },
      { ticks: 353, controls: idle },
    ];
    flight.forEach(({ ticks, controls }) => {
      Array.from({ length: ticks }).forEach(() => store.getState().advanceWorld(controls));
    });
    expect(store.getState().world!.tick).toBe(initial.tick + 400);
  });

  console.log(`BM1 golden replay world parses: ${parses}`);
  expectGoldenWorld(new URL('./golden/world.json', import.meta.url), store.getState().world!);
});
