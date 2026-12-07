import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '../../src/app/app-store';
import { createSaveSnapshot, parseSaveSnapshot } from '../../src/persistence/save-snapshot';
import type { VisitEncounterContext } from '../../src/simulation/contracts/encounter-rules';
import { captureFleetShip } from '../../src/simulation/features/fleet';
import { selectFleetView } from '../../src/ui/fleet-view';
import { selectSpatialOverview } from '../../src/ui/spatial-overview-view';
import { createFleetFixture } from '../fixtures/fleet-module';

function setup() {
  const encounter = vi.fn((context: VisitEncounterContext) => ({
    ships: [
      {
        definitionId: 1,
        governmentId: 2,
        name: 'Unrostered tender',
        raceId: 1,
        position: context.playerPosition,
        initialTarget: { kind: 'planet' as const },
      },
    ],
    randomState: context.randomState,
  }));
  const game = createFleetFixture({}, { createVisitEncounter: encounter });
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  const world = store.getState().world!;
  const actor = world.entities.find(row => row.kind === 'npc-ship' && row.encounter?.name === 'Unrostered tender')!;
  return { game, store, world, actor, encounter };
}

describe('encounter allegiance and roster ownership', () => {
  it('restores a fleet-government encounter without a deployment or reroll', () => {
    const { game, store, world, actor, encounter } = setup();
    expect(world.fleet!.deployments).toEqual([]);
    const snapshot = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(snapshot)));
    expect(store.getState().world).toEqual(world);
    expect(encounter).toHaveBeenCalledOnce();
    expect(selectFleetView(store.getState(), game)?.ships).toEqual([]);
    expect(selectFleetView(store.getState(), game)?.releaseOffers).toEqual([]);
    expect(
      selectSpatialOverview(store.getState(), game.definition).find(row => row.id === actor.id)
    ).not.toHaveProperty('fleet');
  });

  it('still requires every deployment to join a roster row and the fleet government', () => {
    const { game, world, actor } = setup();
    const owned = captureFleetShip(world, game, actor.id);
    const snapshot = createSaveSnapshot(owned, 'surveyor', game);
    const foreign = {
      ...snapshot,
      world: {
        ...snapshot.world,
        entities: snapshot.world.entities.map(row => (row.id === actor.id ? { ...row, governmentId: 1 } : row)),
      },
    };
    expect(() => parseSaveSnapshot(foreign, game)).toThrow('owned-government actor');
    expect(() =>
      parseSaveSnapshot(
        { ...snapshot, world: { ...snapshot.world, fleet: { ...snapshot.world.fleet, ships: [] } } },
        game
      )
    ).toThrow();
  });

  it('retains the separate capability requirement for silent departures', () => {
    const { game, world, actor } = setup();
    const saved = createSaveSnapshot(world, 'surveyor', game);
    expect(() =>
      parseSaveSnapshot(
        {
          ...saved,
          world: {
            ...saved.world,
            entities: saved.world.entities.map(row =>
              row.id === actor.id ? { ...row, departure: { elapsedTicks: 0, durationTicks: 12, notice: null } } : row
            ),
          },
        },
        game
      )
    ).toThrow('silent departure');
  });
});
