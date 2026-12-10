/** Real-stream trips through the full store: pins ordered arrival notices and the
 * final world random state, so an extra or missing draw anywhere in the pass fails. */
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { assignSystemGovernments } from '@engine/features/governments/governments';
import { createSaveSnapshot } from '@engine/persistence/save-snapshot';
import { parseWorldState, type WorldState } from '@engine/simulation/model/world-state';
import pack from '../public/game/module.json';
import { rules } from '../rules';

const game = createGameModule(pack, rules);
const KLINGON_HOLDOUTS = [43, 38, 45];
const DESTINATION = 4;

/** Earth start without traffic, with many systems primed for each government event. */
function primedWorld(randomState: number): WorldState {
  const store = createAppStore(game);
  store
    .getState()
    .startGame('earth-officer', { captainName: 'Lead', shipName: 'Checker', governmentName: 'Lead Dominion' });
  const start = store.getState().world!;
  const removed = new Set(start.entities.filter(e => e.kind === 'npc-ship').map(e => e.id));
  // Klingon holdouts keep their government so faction 2 has a negative mean.
  const pool = game.definition.systems
    .map(system => system.id)
    .filter(id => id !== 1 && id !== DESTINATION && !KLINGON_HOLDOUTS.includes(id));
  const roles = {
    uninhabited: pool.slice(0, 1),
    emergence: pool.slice(1, 19),
    collapse: pool.slice(19, 33),
    colonies: pool.slice(33, 43),
  };
  const scope = new Map<number, readonly [population: number, strength: number]>([
    ...roles.uninhabited.map(id => [id, [1, 0]] as const),
    ...roles.emergence.map(id => [id, [0, 0]] as const),
    ...roles.collapse.map(id => [id, [4, 500]] as const),
    ...roles.colonies.map(id => [id, [3, 500]] as const),
  ]);
  const primed = parseWorldState({
    ...start,
    randomState,
    selectedTargetEntityId: null,
    entities: start.entities.filter(e => !removed.has(e.id)),
    specialActorSlots: start.specialActorSlots.map(id => (id !== null && removed.has(id) ? null : id)),
    production: {
      ...start.production!,
      population: [
        ...start.production!.population.filter(row => !scope.has(row.systemId)),
        ...[...scope].map(([systemId, [populationBillions]]) => ({ systemId, populationBillions })),
      ],
    },
    lifecycle: {
      ...start.lifecycle,
      systemStrength: start.lifecycle.systemStrength.map(row =>
        scope.has(row.systemId) ? { ...row, value: scope.get(row.systemId)![1] } : row
      ),
      systemStanding: [
        ...start.lifecycle.systemStanding.filter(row => !KLINGON_HOLDOUTS.includes(row.systemId)),
        ...KLINGON_HOLDOUTS.map(systemId => ({ systemId, value: -60 })),
      ],
    },
  });
  return assignSystemGovernments(primed, game, [
    ...roles.emergence.map(systemId => ({ systemId, governmentId: null, opposingGovernmentId: null })),
    ...roles.collapse.map((systemId, i) => ({ systemId, governmentId: 17 + i, opposingGovernmentId: 2 })),
    ...roles.colonies.map(systemId => ({ systemId, governmentId: 16, classificationId: 3 })),
  ]);
}

function trip(randomState: number) {
  const store = createAppStore(game);
  store
    .getState()
    .restoreSaveSnapshot(
      JSON.parse(JSON.stringify(createSaveSnapshot(primedWorld(randomState), 'earth-officer', game)))
    );
  store.getState().selectDestination({ destinationSystemId: DESTINATION });
  const arrival = store.getState().travelToSelectedDestination()!;
  store.getState().finishTravel(arrival);
  return store.getState().world!;
}

describe('BM1 arrival government events on the real random stream', () => {
  it('reports emergence, a war on a colony and an uninhabited world in slot order', () => {
    const arrived = trip(59);
    expect(arrived.arrivalNotices?.map(notice => notice.message)).toEqual([
      'The Zeeld Union has risen on the planet Quintus.',
      'The Lysian has declared war on the planet Quintus.',
      'The Ailde Empire has risen on the planet Rigel.',
      'The Lysian has declared war on the planet Rigel.',
      'Reports coming in that 2 billion people have evacuated the planet Vulcan due to lack of protection.',
      'Reports indicate the planet Vulcan is now completely uninhabited.',
      "The Klingon Empire has declared war on your planet Du'Qot.",
      'Your empire has generated 10050 bars of latinum.',
      'No other events have occured.',
    ]);
    expect(arrived.randomState).toBe(1688472584);
  });

  it('reports a collapse with its numeric opponent', () => {
    const arrived = trip(49);
    expect(arrived.arrivalNotices?.map(notice => notice.message)).toContain(
      'The Vaunn Order has been destroyed by the 2 on the planet Tepos.'
    );
    expect(arrived.randomState).toBe(2236308011);
  });
});
