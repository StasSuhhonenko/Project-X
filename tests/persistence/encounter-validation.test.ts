/** Independent authored encounters exercise restore across station lifecycle,
 * ordinary and unowned systems. Forged inputs must never publish store state. */
import { describe, expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { createAppStore, type AppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import type { SaveSnapshot } from '../../src/persistence/save-snapshot';
import type { NpcShipEntity } from '../../src/simulation/model/world-state';
import { rules } from '../fixtures/quiet-demo-rules';

const offer = {
  goodsId: 'survey-crystals',
  label: 'Survey Crystals',
  stockTons: 5,
  pricePerTon: 12,
  currencyId: 'credits',
};
function session(systemId = 1, withOffer = true, withLifecycle = true) {
  const { lifecycle: originalLifecycle, ...definition } = demo;
  const game = createGameModule(
    {
      ...definition,
      ...(withLifecycle ? { lifecycle: originalLifecycle } : {}),
      starts: [
        {
          ...demo.starts[0]!,
          systemStandingDefaults: withLifecycle ? demo.starts[0]!.systemStandingDefaults : [],
          player: { ...demo.starts[0]!.player, systemId },
          npcSpawn: {
            shipDefinitionId: 1,
            governmentId: 1,
            encounterId: 'station-patrol',
            seed: 7,
            ...(withOffer ? { tradeOffer: offer } : {}),
          },
        },
      ],
    },
    {
      ...rules,
      createStartingNpc: context => {
        if (context.targetCandidates.some(candidate => candidate.kind === 'station'))
          return rules.createStartingNpc(context);
        // Independent authored stationless encounter: no fabricated station target.
        const planet = context.targetCandidates.find(candidate => candidate.kind === 'planet')!;
        return {
          position: { x: context.playerPosition.x + 20, y: context.playerPosition.y },
          targetEntityId: planet.id,
          targetOffset: { x: 0, y: 0 },
          randomState: context.seed,
        };
      },
    }
  );
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  return { game, store, snapshot: store.getState().captureSaveSnapshot() };
}
const encounter = (snapshot: SaveSnapshot) =>
  snapshot.world.entities.find(
    (entity): entity is NpcShipEntity => entity.kind === 'npc-ship' && entity.generation === null
  )!;
function replace(snapshot: SaveSnapshot, change: (actor: NpcShipEntity) => unknown) {
  return {
    ...snapshot,
    world: {
      ...snapshot.world,
      entities: snapshot.world.entities.map(entity =>
        entity.id === encounter(snapshot).id ? change(encounter(snapshot)) : entity
      ),
    },
  };
}
function rejectsAtomically(store: AppStore, input: unknown) {
  const before = store.getState();
  let publications = 0;
  const unsubscribe = store.subscribe(() => {
    publications += 1;
  });
  try {
    expect(() => store.getState().restoreSaveSnapshot(input)).toThrow();
  } finally {
    unsubscribe();
  }
  expect(store.getState()).toBe(before);
  expect(publications).toBe(0);
}

describe('authored encounter save boundaries', () => {
  it.each([1, 2, 3])('rejects a second ungenerated encounter in system%s before publication', systemId => {
    const { store, snapshot } = session(systemId),
      npc = encounter(snapshot);
    const input = {
      ...snapshot,
      world: {
        ...snapshot.world,
        nextEntitySequence: snapshot.world.nextEntitySequence + 1,
        entities: [...snapshot.world.entities, { ...npc, id: `entity-${snapshot.world.nextEntitySequence}` }],
      },
    };
    rejectsAtomically(store, input);
  });

  it('enforces the same collection bound when the module has no station lifecycle', () => {
    const { store, snapshot } = session(1, true, false),
      npc = encounter(snapshot);
    rejectsAtomically(store, {
      ...snapshot,
      world: {
        ...snapshot.world,
        nextEntitySequence: snapshot.world.nextEntitySequence + 1,
        entities: [...snapshot.world.entities, { ...npc, id: `entity-${snapshot.world.nextEntitySequence}` }],
      },
    });
  });

  it('rejects an encounter when the selected start declares none', () => {
    const { snapshot } = session();
    const plain = createGameModule(demo, rules),
      store = createAppStore(plain);
    store.getState().startGame('surveyor');
    rejectsAtomically(store, snapshot);
  });

  it('rejects a different encounter ship definition, even with available visuals', () => {
    const { store, snapshot } = session();
    rejectsAtomically(
      store,
      replace(snapshot, npc => ({ ...npc, definitionId: 3 }))
    );
  });

  it.each([
    { goodsId: 'replacement-goods' },
    { label: 'Changed Label' },
    { pricePerTon: 13 },
    { currencyId: 'fuel' },
    { stockTons: 6 },
  ])('rejects forged immutable offer or excessive stock %j', change => {
    const { store, snapshot } = session();
    const input = replace(snapshot, npc => ({ ...npc, tradeOffer: { ...npc.tradeOffer!, ...change } }));
    const before = structuredClone(input);
    rejectsAtomically(store, input);
    expect(input).toEqual(before);
  });

  it('rejects removed supply and accepts seeded supply for an encounter without an authored override', () => {
    const merchant = session();
    rejectsAtomically(
      merchant.store,
      replace(merchant.snapshot, npc => ({ ...npc, tradeOffer: null }))
    );
    const ordinary = session(2, false);
    // The merchant market generates supply and demand for an ordinary encounter, even without an authored override.
    expect(encounter(ordinary.snapshot).tradeOffer).toEqual(offer);
    rejectsAtomically(
      ordinary.store,
      replace(ordinary.snapshot, npc => ({ ...npc, tradeOffer: { ...offer, pricePerTon: 13 } }))
    );
    ordinary.store.getState().restoreSaveSnapshot(ordinary.snapshot);
    expect(ordinary.store.getState().captureSaveSnapshot()).toEqual(ordinary.snapshot);
  });

  it('accepts actual partial and exhausted purchases without replenishing stock on restore', () => {
    const { store, snapshot } = session();
    store.getState().selectTarget(encounter(snapshot).id);
    store.getState().purchaseCargo(2);
    const partial = store.getState().captureSaveSnapshot();
    expect(encounter(partial).tradeOffer!.stockTons).toBe(3);
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(partial)));
    expect(store.getState().captureSaveSnapshot()).toEqual(partial);
    store.getState().purchaseCargo(3);
    const exhausted = store.getState().captureSaveSnapshot();
    expect(encounter(exhausted).tradeOffer!.stockTons).toBe(0);
    store.getState().restoreSaveSnapshot(exhausted);
    expect(store.getState().captureSaveSnapshot()).toEqual(exhausted);
  });

  it('accepts no encounter after actual departure and rejects reinsertion in an unowned destination', () => {
    const { store, snapshot } = session();
    store.getState().selectDestination({ destinationSystemId: 2 });
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(arrival).not.toBeNull();
    store.getState().finishTravel(arrival);
    const away = store.getState().captureSaveSnapshot();
    expect(away.world.entities.some(entity => entity.kind === 'npc-ship')).toBe(false);
    store.getState().restoreSaveSnapshot(away);
    const npc = encounter(snapshot),
      id = `entity-${away.world.nextEntitySequence}`;
    rejectsAtomically(store, {
      ...away,
      world: {
        ...away.world,
        nextEntitySequence: away.world.nextEntitySequence + 1,
        entities: [
          ...away.world.entities,
          {
            ...npc,
            id,
            location: { ...npc.location, systemId: 2 },
            navigation: { targetEntityId: away.world.playerEntityId, targetOffset: { x: 0, y: 0 } },
          },
        ],
      },
    });
    store.getState().selectDestination({ destinationSystemId: 1 });
    const returned = store.getState().travelToSelectedDestination()!;
    store.getState().finishTravel(returned);
    const revisit = store.getState().captureSaveSnapshot();
    expect(revisit.world.entities.some(entity => entity.kind === 'npc-ship')).toBe(false);
    store.getState().restoreSaveSnapshot(revisit);
  });

  it('preserves the pending arrival and save lock when a malformed encounter restore fails', () => {
    const { store, snapshot } = session();
    store.getState().selectDestination({ destinationSystemId: 2 });
    const origin = store.getState().world,
      arrival = store.getState().travelToSelectedDestination()!;
    rejectsAtomically(
      store,
      replace(snapshot, npc => ({ ...npc, tradeOffer: { ...npc.tradeOffer!, pricePerTon: 13 } }))
    );
    expect(store.getState().world).toBe(arrival);
    expect(() => store.getState().captureSaveSnapshot()).toThrow('Travel must finish before saving');
    store.getState().rollbackFailedTravel(arrival);
    expect(store.getState().world).toBe(origin);
    expect(() => store.getState().captureSaveSnapshot()).not.toThrow();
  });
});
