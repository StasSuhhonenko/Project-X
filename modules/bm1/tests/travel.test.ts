/** Source-rule checks and atomic transition using recovered map markers. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { selectPlayerEntity, WorldStateSchema } from '@engine/simulation/model/world-state';
import { rules } from '../rules';
import { isEncounterShip, withoutEncounterShips } from './population';

const staged = JSON.parse(readFileSync('modules/bm1/public/game/module.json', 'utf8'));
const idle = { accelerate: false, decelerate: false, turnLeft: false, turnRight: false };
const create = (input = staged) => {
  const store = createAppStore(createGameModule(input, rules));
  store.getState().startGame('earth-officer');
  store.getState().selectDestination({ destinationSystemId: 12 });
  return store;
};

describe('BM1 first inter-system transition', () => {
  it('spends three antimatter, advances 31 days and composes Vulcan once when fueled', () => {
    const input = structuredClone(staged);
    input.starts[0].player.resources.antimatter = 6;
    const first = create(input);
    const second = create(input);
    // The Earth start allocates its visit encounter ships, so the
    // Vulcan arrival continues from the allocator rather than from entity-20.
    const departureSequence = first.getState().world!.nextEntitySequence;
    [first, second].forEach(store => {
      const arrival = store.getState().travelToSelectedDestination();
      expect(arrival).not.toBeNull();
      // Explicitly acknowledge scene readiness before testing resumed ticks;
      // pending arrivals intentionally reject updates to preserve exact rollback.
      store.getState().finishTravel(arrival!);
      Array.from({ length: 12 }).forEach(() => store.getState().advanceWorld(idle));
    });
    expect(first.getState().world).toEqual(second.getState().world);
    const world = first.getState().world!;
    const player = selectPlayerEntity(world);
    // Page-1-93293.as: the jump re-enters at full forward speed, distant from
    // the planet (placement and heading pinned in travel-arrival.test.ts).
    expect(player.location.systemId).toBe(12);
    const vessel = staged.content.entityDefinitions.find((entity: { id: number }) => entity.id === player.definitionId);
    expect(player.motion.speedPerFrame).toBe(-vessel.maximumSpeedPerFrame);
    expect(player.inventory.resources).toEqual({ latinum: 1500, deuranium: 0, antimatter: 3 });
    expect(world.date).toEqual({ major: 2903, minor: 34 });
    expect(world.tick).toBe(12);
    expect(world.selectedDestinationSystemId).toBeNull();
    expect(withoutEncounterShips(world).map(entity => [entity.id, entity.kind])).toEqual([
      ['entity-1', 'player-ship'],
      [`entity-${departureSequence}`, 'planet'],
      ...Array.from({ length: 5 }, (_, index) => [`entity-${departureSequence + 1 + index}`, 'station']),
    ]);
    // Vulcan's visit encounter follows its stations in the same allocator run.
    expect(world.entities.filter(isEncounterShip).every(ship => Number(ship.id.slice(7)) > departureSequence + 5)).toBe(
      true
    );
    expect(world.entities.find(entity => entity.kind === 'station')).toMatchObject({ stationId: 'vulcan-university' });
    expect(WorldStateSchema.parse(world)).toBeDefined();
    first.getState().travelToSelectedDestination();
    expect(first.getState().world).toBe(world);
  });

  it('honors the strict reserve threshold even if the debit itself is affordable', () => {
    const store = create();
    const selected = store.getState().world!;
    store.getState().travelToSelectedDestination();
    expect(store.getState().world).toBe(selected);
    expect(
      rules.canDepart({
        routeKind: 'map',
        progression: null,
        destinationSystemId: 12,
        origin: { x: 0, y: 0 },
        destination: { x: 0, y: 50 },
        estimate: { durationDays: 10, advanceDays: 10, fuelResourceId: 'antimatter', fuelUnits: 1 },
        fuelBalance: 5,
        fuelEfficiency: 3,
      })
    ).toBe(false);
  });

  it('rejects missing geometry before charging or changing system', () => {
    const input = structuredClone(staged);
    input.systems[1].mapPosition = null;
    const store = create(input);
    const selected = store.getState().world!;
    store.getState().travelToSelectedDestination();
    expect(store.getState().world).toBe(selected);
  });
});
