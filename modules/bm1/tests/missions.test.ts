/** Source mission formulas, draw accounting and real module save/delivery lifecycle.
 * Fixed deterministic port streams verify policy, not native Flash scheduling. */
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { selectMissionView } from '@engine/features/missions/mission-view';
import { negotiateContract, transportToSurface } from '@engine/features/missions/missions';
import { nextRandomInteger } from '@engine/random/seeded-random';
import { createProgressionState } from '@engine/simulation/model/progression-state';
import { parseWorldState, selectPlayerEntity, type WorldState } from '@engine/simulation/model/world-state';
import { readLocalJson } from '../../../tests/fixtures/local-evidence';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { hasRecoveryEvidence } from './recovery-evidence';
import { resolveProgression } from '../features/progression/progression-rules';
import { createCargoMarket } from '../features/trade/cargo-rules';
import { missionData } from '../features/missions/mission-data';
import { missions } from '../features/missions/mission-rules';

const recovery = readLocalJson('analysis/bm1/C8_MISSIONS_RECOVERY.json');

const game = createGameModule(pack, rules);
const system = game.definition.systems.find(s => s.id === 1)!;
const captain = createProgressionState(game.definition.progression, 7)!;
const context = (seed: number) => ({ seed, system, systems: game.definition.systems, standing: [], stationIds: [] });
const makeRef = (world: WorldState, stationId: string | null = null) => ({
  visitEntityId: world.missions!.visitEntityId,
  systemId: world.missions!.systemId,
  seed: world.missions!.seed,
  kind: stationId === null ? ('planet' as const) : ('station' as const),
  stationId,
});
const setup = () => {
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  return store;
};
function atSurface(world: WorldState, cargo = selectPlayerEntity(world).inventory.cargo): WorldState {
  const player = selectPlayerEntity(world),
    planet = world.entities.find(e => e.kind === 'planet')!;
  return parseWorldState({
    ...world,
    entities: world.entities.map(e =>
      e.id === player.id
        ? {
            ...player,
            location: { ...player.location, position: planet.location.position },
            inventory: { ...player.inventory, cargo },
          }
        : e
    ),
  });
}

describe('Mission generation and source index joins', () => {
  it.each([0, 1, 99, 123456, 0xffffffff])(
    'consumes four planet terms, optional hazard, then AT with no repeated price adjustment draws, seed %s',
    seed => {
      [false, true].forEach(hostile => {
        let state = seed;
        const draw = (n: number) => {
          const next = nextRandomInteger(state, n);
          state = next.state;
          return next.value;
        };
        const tons = draw(500) + 20,
          goodsIndex = draw(42),
          destination = draw(50) + 1,
          base = (draw(100) + 20) * 0.2;
        const hazard = hostile ? draw(10) + 1 : 0;
        const index = draw(31) + 1;
        const result = missions.createVisitMissions({
          ...context(seed),
          standing: [{ systemId: destination, value: hostile ? -1 : 1 }],
        });
        expect(result.randomState).toBe(state);
        expect(result.surfaceMissionIndex).toBe(index);
        if ([33, 47].includes(destination)) {
          expect(result.planetOffer).toBeNull();
          return;
        }
        expect(result.planetOffer).toEqual({
          tons,
          goodsId: game.definition.commerce!.goods[goodsIndex]!.id,
          destinationSystemId: destination,
          basePayPerTon: base,
          hazardPayPerTon: hazard,
          negotiated: false,
        });
      });
    }
  );
  it('authenticates all50 destination joins, preserves Konae ID26 and explicitly excludes unavailable33/47', () => {
    expect(missionData.destinations.filter(d => d.systemId === null).map(d => d.sourceIndex)).toEqual([33, 47]);
    expect(missionData.destinations[25]).toEqual({ sourceIndex: 26, sourceName: 'Konael', systemId: 26 });
    [1, 29, 32, 34].forEach(id => expect(missionData.destinations[id - 1]!.systemId).toBe(id));
    [33, 47].forEach(destination => {
      const seed = Array.from({ length: 10000 }, (_, i) => i).find(seed => {
        let state = nextRandomInteger(seed, 500).state;
        state = nextRandomInteger(state, 42).state;
        return nextRandomInteger(state, 50).value + 1 === destination;
      })!;
      expect(seed).toBeDefined();
      expect(missions.createVisitMissions(context(seed)).planetOffer).toBeNull();
    });
  });
  it.each([1, 99, 0xffffffff])(
    'replays market station draws and consumes21 only for non-market actors, seed %s',
    seed => {
      const stationId = system.stations[0]!.id;
      const market = createCargoMarket({ seed, system, kind: 'station', definitionId: 70, authoredSupply: null });
      let replayState = seed;
      const draw = (n: number) => {
        const next = nextRandomInteger(replayState, n);
        replayState = next.state;
        return next.value;
      };
      draw(73);
      const tons = draw(100) + 20,
        goodsIndex = draw(42),
        destination = draw(50) + 1,
        base = (draw(200) + 20) * 0.2;
      const result = missions.createVisitMissions({
        ...context(market.randomState),
        stationIds: [stationId],
        stationMarketSeeds: { [stationId]: seed },
      });
      const expected = missions.createVisitMissions(context(market.randomState));
      expect(result.randomState).toBe(expected.randomState); // replay never debits live RNG
      if (![33, 47].includes(destination))
        expect(result.stationOffers[stationId]).toEqual({
          tons,
          goodsId: game.definition.commerce!.goods[goodsIndex]!.id,
          destinationSystemId: destination,
          basePayPerTon: base,
          hazardPayPerTon: 0,
          negotiated: false,
        });
      const withoutMarket = missions.createVisitMissions({ ...context(seed), stationIds: [stationId] });
      let state = missions.createVisitMissions(context(seed)).randomState;
      Array.from({ length: 21 }).forEach(() => {
        state = nextRandomInteger(state, 1).state;
      });
      expect(withoutMarket.randomState).toBe(state);
      // Station has no hazard draw even when every destination has negative standing.
      expect(
        missions.createVisitMissions({
          ...context(seed),
          stationIds: [stationId],
          stationMarketSeeds: { [stationId]: seed },
          standing: game.definition.systems.map(s => ({ systemId: s.id, value: -100 })),
        }).stationOffers[stationId]
      ).toEqual(result.stationOffers[stationId]);
    }
  );
});

describe('Mission payment, negotiation and progression', () => {
  const offer = {
    tons: 20,
    goodsId: 'beer',
    destinationSystemId: 26,
    basePayPerTon: 2.2,
    hazardPayPerTon: 3,
    negotiated: false,
  };
  it('floors the correct price, clamps to capacity and refuses empty holds without drawing', () => {
    expect(missions.quoteContractAcceptance({ offer, kind: 'planet', freeCapacity: 3 })).toEqual({
      tons: 3,
      payout: 15,
    });
    expect(missions.quoteContractAcceptance({ offer, kind: 'station', freeCapacity: 3 })).toEqual({
      tons: 3,
      payout: 6,
    });
    expect(missions.quoteContractAcceptance({ offer, kind: 'planet', freeCapacity: 30 })).toEqual({
      tons: 20,
      payout: 104,
    });
    expect(missions.quoteContractAcceptance({ offer, kind: 'planet', freeCapacity: 0 })).toEqual({
      refusal: 'You have no cargo room to accept. Dump some cargo.',
    });
  });
  it.each([0, 0.99, 1, 50])('uses updated floored negotiation capped at1, experience %s', negotiation => {
    const extent = negotiation < 1 ? 10 : 9;
    Array.from({ length: 100 }, (_, i) => i * 1234567).forEach(randomState => {
      const chance = nextRandomInteger(randomState, extent);
      const increase = nextRandomInteger(chance.state, 20);
      expect(
        missions.resolveContractNegotiation({
          offer,
          progression: { ...captain, experience: { ...captain.experience, negotiation } },
          randomState,
        })
      ).toEqual({
        success: chance.value === 1,
        basePayPerTon: chance.value === 1 ? offer.basePayPerTon + increase.value + 1 : offer.basePayPerTon,
        randomState: chance.value === 1 ? increase.state : chance.state,
      });
    });
  });
  it.each([false, true])('removes failed offers or latches successful offers exactly once (%s)', success => {
    const world = setup().getState().world!,
      stationId = world.missions!.stationIds[0]!;
    const seed = Array.from({ length: 10000 }, (_, i) => i * 1000).find(
      seed => (nextRandomInteger(seed, 10).value === 1) === success
    )!;
    const prepared = parseWorldState({
      ...world,
      randomState: seed,
      missions: { ...world.missions!, stationOffers: { ...world.missions!.stationOffers, [stationId]: offer } },
    });
    const next = negotiateContract(prepared, game, makeRef(world, stationId));
    expect(Boolean(next.missions!.stationOffers[stationId])).toBe(success);
    expect(next.progression!.tallies.merchant).toBe(1);
    expect(next.progression!.experience.negotiation).toBeGreaterThan(0);
    expect(negotiateContract(next, game, makeRef(world, stationId))).toBe(next);
  });
  it('awards only the recovered captain effects and no fallback experience', () => {
    const base = { progression: captain, randomState: 7 };
    const gain = nextRandomInteger(7, 2);
    expect(resolveProgression({ ...base, kind: 'contract-accept', offerKind: 'planet' })?.delta.tallies).toEqual({
      trader: 1,
    });
    expect(resolveProgression({ ...base, kind: 'contract-accept', offerKind: 'station' })).toBeNull();
    expect(resolveProgression({ ...base, kind: 'contract-delivery', destinationSystemId: 26 })).toEqual({
      delta: { experience: { trade: (gain.value + 1) * 0.5 }, tallies: {} },
      randomState: gain.state,
    });
    expect(resolveProgression({ ...base, kind: 'surface-mission', standingDelta: 0 })).toBeNull();
    expect(resolveProgression({ ...base, kind: 'surface-mission', standingDelta: -2 })?.delta.experience).toEqual({
      'away-team': (gain.value + 1) * 0.5,
    });
  });
});

describe('Surface mission lifecycle', () => {
  it('rejects forged commerce replay seeds atomically on restore', () => {
    const store = setup(),
      snapshot = store.getState().captureSaveSnapshot(),
      before = store.getState();
    const id = snapshot.world.missions!.stationIds[0]!;
    expect(() =>
      store.getState().restoreSaveSnapshot({
        ...snapshot,
        world: {
          ...snapshot.world,
          missions: {
            ...snapshot.world.missions!,
            stationMarketSeeds: { ...snapshot.world.missions!.stationMarketSeeds, [id]: 123 },
          },
        },
      })
    ).toThrow();
    expect(store.getState()).toBe(before);
  });
  it.skipIf(!hasRecoveryEvidence)(
    'stages every exact recovery text and adjustment, including unreachable entries',
    () => {
      expect(missionData.missions).toEqual(
        recovery.awayTeam.table.map((row: { index: number; text: string; prestigeAdjustment: number }) => ({
          index: row.index,
          text: row.text,
          standingDelta: row.prestigeAdjustment,
        }))
      );
    }
  );
  it.each([
    [1, 2],
    [2, 0],
    [4, -2],
    [30, -2],
    [31, 1],
  ])('applies index%s standing delta%s to current system and awards only nonzero away missions', (index, delta) => {
    const original = atSurface(setup().getState().world!);
    const world = parseWorldState({ ...original, missions: { ...original.missions!, surfaceMissionIndex: index } });
    const next = transportToSurface(world, game);
    expect(next.lifecycle.systemStanding.find(s => s.systemId === 1)!.value).toBe(
      world.lifecycle.systemStanding.find(s => s.systemId === 1)!.value + delta
    );
    if (delta === 0) {
      expect(next.progression).toEqual(world.progression);
      return;
    }
    expect(next.progression!.experience['away-team']).toBeGreaterThan(0);
  });
  it.each([0, 1, 2, 3, 15, 31, 32, 33, 34, 35])(
    'preserves exact table text and signed adjustment at index%s',
    missionIndex => {
      const row = missionData.missions[missionIndex]!;
      expect(missions.resolveSurfaceMission({ system, population: 9, missionIndex })).toEqual({
        message: `    ${row.text} Prestige adjusts ${row.standingDelta}%.`,
        standingDelta: row.standingDelta,
      });
    }
  );
  it('consumes an away-team mission once then shows fallback without another award', () => {
    const world = atSurface(setup().getState().world!);
    const result = transportToSurface(world, game);
    expect(result.missions!.surfaceMissionIndex).toBe(0);
    const again = transportToSurface(result, game);
    expect(again.progression).toEqual(result.progression);
    expect(selectPlayerEntity(again).feedback.notice?.message).toBe(
      missions.resolveSurfaceMission({ system, population: 9, missionIndex: 0 }).message
    );
  });
  it('refuses transport outside overlap', () => {
    const world = setup().getState().world!,
      player = selectPlayerEntity(world);
    const far = parseWorldState({
      ...world,
      entities: world.entities.map(e =>
        e.id === player.id ? { ...player, location: { ...player.location, position: { x: 1e9, y: 1e9 } } } : e
      ),
    });
    expect(transportToSurface(far, game)).toBe(far);
  });
  it.each([0, 9])('delivers position%s regardless of negative population with exact orbital text', slot => {
    const source = setup().getState().world!;
    // The active system's saved population controls the delivery text after entry.
    const depopulated = parseWorldState({
      ...source,
      production: { ...source.production!, population: [{ systemId: 1, populationBillions: -1 }] },
    });
    const world = atSurface(depopulated, [
      { slot, tons: 2, goodsId: 'beer', contract: { destinationSystemId: 1, payout: 15 } },
    ]);
    const next = transportToSurface(world, game);
    expect(selectPlayerEntity(next).inventory.resources.latinum).toBe(
      selectPlayerEntity(world).inventory.resources.latinum! + 15
    );
    expect(selectPlayerEntity(next).feedback.notice?.message).toBe(
      '    You transport 2 tons of Beer to a transport container in orbit of the planet. 15 bars of latinum are beamed to your ship.'
    );
    expect(selectPlayerEntity(next).inventory.cargo).toEqual([]);
    expect(transportToSurface(next, game)).toBe(next);
  });
  it('delivers Konae26 by ID and only the first of two matching contracts', () => {
    const authored = {
      ...pack,
      starts: pack.starts.map(start =>
        start.id === 'earth-officer' ? { ...start, player: { ...start.player, systemId: 26 } } : start
      ),
    };
    const local = createGameModule(authored, rules),
      store = createAppStore(local);
    store.getState().startGame('earth-officer');
    const world = atSurface(store.getState().world!, [
      { slot: 0, tons: 1, goodsId: 'beer', contract: { destinationSystemId: 26, payout: 7 } },
      { slot: 9, tons: 2, goodsId: 'beer', contract: { destinationSystemId: 26, payout: 11 } },
    ]);
    const next = transportToSurface(world, local);
    expect(selectPlayerEntity(next).inventory.cargo.map(pod => pod.slot)).toEqual([9]);
    expect(selectPlayerEntity(next).inventory.resources.latinum).toBe(
      selectPlayerEntity(world).inventory.resources.latinum! + 7
    );
    expect(selectPlayerEntity(next).feedback.notice?.message).toBe(
      '    You transport 1 tons of Beer to the surface. 7 bars of latinum are beamed to your ship.'
    );
    expect(next.missions!.surfaceMissionIndex).toBe(world.missions!.surfaceMissionIndex);
    expect(selectPlayerEntity(transportToSurface(next, local)).inventory.cargo).toEqual([]);
  });
  it('accepts an actual planet offer, travels, saves/restores, pays once and clears cargo', () => {
    const store = setup();
    const start = store.getState().captureSaveSnapshot();
    // Funding/navigation fixture lets this integration follow whichever maintained
    // destination the real visit generated, including the nebula entry restriction.
    store.getState().restoreSaveSnapshot({
      ...start,
      world: {
        ...start.world,
        progression: {
          ...start.world.progression!,
          experience: { ...start.world.progression!.experience, navigation: 100 },
        },
        entities: start.world.entities.map(e =>
          e.kind === 'player-ship'
            ? { ...e, inventory: { ...e.inventory, resources: { ...e.inventory.resources, antimatter: 1e6 } } }
            : e
        ),
      },
    });
    const before = store.getState().world!,
      displayed = selectMissionView(store.getState(), game)!.offers.find(o => o.ref.kind === 'planet')!;
    expect(displayed).toBeDefined();
    expect(store.getState().acceptContract(displayed.ref)).toBe(true);
    const cargo = selectPlayerEntity(store.getState().world!).inventory.cargo[0]!;
    expect(store.getState().world!.progression!.tallies.trader).toBe(1);
    store.getState().selectDestination({ destinationSystemId: cargo.contract!.destinationSystemId });
    const arrival = store.getState().travelToSelectedDestination();
    expect(arrival).not.toBeNull();
    store.getState().finishTravel(arrival!);
    const save = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot({ ...save, world: atSurface(save.world) });
    const balance = selectPlayerEntity(store.getState().world!).inventory.resources.latinum!;
    expect(store.getState().transportToSurface()).toBe(true);
    const paid = store.getState().world!;
    expect(selectPlayerEntity(paid).inventory.resources.latinum).toBe(balance + cargo.contract!.payout);
    expect(selectPlayerEntity(paid).inventory.cargo).toEqual([]);
    expect(paid.progression!.experience.trade).toBeGreaterThan(before.progression!.experience.trade!);
    store.getState().transportToSurface();
    expect(selectPlayerEntity(store.getState().world!).inventory.resources.latinum).toBe(
      balance + cargo.contract!.payout
    );
  });
});
