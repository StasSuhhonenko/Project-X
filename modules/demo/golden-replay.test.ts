import { expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { IDLE_PLAYER_CONTROLS as idle } from '@engine/simulation/commands/player-controls';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import { countWorldParses, expectGoldenWorld } from '../../tests/fixtures/golden-replay';
import definition from './public/game/module.json';
import { rules } from './rules';

it('replays a purchase, platform destruction and travel from a fixed survey start', () => {
  const game = createGameModule(definition, rules);
  const store = createAppStore(game, { sessionSeed: () => 73 });
  const parses = countWorldParses(() => {
    store.getState().startGame('lifecycle-survey');
    const initial = store.getState().world!;
    const station = initial.entities.find(entity => entity.kind === 'station' && entity.stationId === 'lumen-array')!;
    store.getState().selectTarget(station.id);
    store.getState().tradeCargo({ merchantEntityId: station.id, systemId: 3, side: 'buy', row: 0, quantityTons: 1 });
    expect(selectPlayerEntity(store.getState().world!).inventory.cargo).toEqual([
      { slot: 0, goodsId: 'survey-crystals', tons: 1 },
    ]);

    let destroyed = false;
    const unsubscribe = store.subscribe(({ world }) => {
      if (world?.actorDeathEvents.some(event => event.actorEntityId === station.id)) destroyed = true;
    });
    try {
      Array.from({ length: 60 }).forEach(() => store.getState().advanceWorld({ ...idle, firePrimary: true }));
    } finally {
      unsubscribe();
    }
    expect(destroyed).toBe(true);
    expect(store.getState().world!.entities.some(entity => entity.id === station.id)).toBe(false);

    store.getState().selectDestination({ destinationSystemId: 1 });
    const arrival = store.getState().travelToSelectedDestination();
    expect(arrival).not.toBeNull();
    store.getState().finishTravel(arrival!);
    expect(selectPlayerEntity(store.getState().world!).location.systemId).toBe(1);

    const flight = [
      { ticks: 10, controls: { ...idle, accelerate: true } },
      { ticks: 15, controls: { ...idle, turnRight: true } },
      { ticks: 10, controls: { ...idle, decelerate: true } },
      { ticks: 305, controls: idle },
    ];
    flight.forEach(({ ticks, controls }) => {
      Array.from({ length: ticks }).forEach(() => store.getState().advanceWorld(controls));
    });
    expect(store.getState().world!.tick).toBe(initial.tick + 400);
  });

  console.log(`Demo golden replay world parses: ${parses}`);
  expectGoldenWorld(new URL('./golden/world.json', import.meta.url), store.getState().world!);
});
