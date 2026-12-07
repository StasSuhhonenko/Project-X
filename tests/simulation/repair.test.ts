/** Independent-module coverage for the shared repair state machine. */
import { describe, expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { quotePlayerRepair } from '../../src/simulation/features/repair';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';

function createDamagedDemo() {
  const authored = structuredClone(demo);
  authored.starts[0]!.player.hull = 70;
  authored.starts[0]!.player.shields = 20;
  const gameModule = createGameModule(authored, rules);
  const store = createAppStore(gameModule);
  store.getState().startGame('surveyor');
  return { gameModule, store };
}

describe('shared repair orchestration', () => {
  it('supports an independently authored cost, currency and progress rate', () => {
    const { gameModule, store } = createDamagedDemo();
    const world = store.getState().world!;
    const player = selectPlayerEntity(world);
    const vessel = gameModule.catalog.getShipDefinition(player.definitionId)!;
    const system = gameModule.definition.systems.find(candidate => candidate.id === player.location.systemId)!;
    expect(quotePlayerRepair(world, { vessel, system, rules })).toEqual({ resourceId: 'credits', cost: 4 });

    store.getState().beginRepair();
    expect(selectPlayerEntity(store.getState().world!).inventory.resources.credits).toBe(246);
    Array.from({ length: 5 }).forEach(() =>
      store.getState().advanceWorld({
        accelerate: false,
        decelerate: false,
        turnLeft: false,
        turnRight: false,
      })
    );
    expect(selectPlayerEntity(store.getState().world!)).toMatchObject({
      condition: { hull: 80, shields: 25, repairing: false },
      feedback: { notice: { code: 'service-complete' } },
    });
  });

  it('leaves a full vessel unchanged when start is requested', () => {
    const gameModule = createGameModule(demo, rules);
    const store = createAppStore(gameModule);
    store.getState().startGame('surveyor');
    const before = store.getState().world!;
    store.getState().beginRepair();
    expect(store.getState().world).toBe(before);
  });
});
