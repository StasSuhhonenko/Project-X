import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { createTravelPresentation } from '@engine/features/travel/travel-presentation-view';
import { nextRandomInteger } from '@engine/random/seeded-random';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import { createStartConstructionIntent, selectConstructionView } from '@engine/ui/construction-view';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { layoutHudText } from '../shell/hud/hud-glyphs';
import { travelContent } from '../features/travel/ui/travel-content';
import { travelReport } from '../features/travel/ui/travel-read-model';
import { production } from '../features/production/production-rules';

const startId = 'earth-officer';
const seed = 1000;
const footer = 'No other events have occured.';
const home = pack.systems.find(system => system.id === 1)!;

function afterPlanetChecks(randomState: number) {
  return Array.from({ length: 55 }).reduce<number>(state => nextRandomInteger(state, 20).state, randomState);
}

function setup(types: readonly number[] = []) {
  const content = structuredClone(pack);
  const start = content.starts.find(row => row.id === startId)!;
  start.player.resources.deuranium = 1_000_000;
  start.player.resources.antimatter = 1_000;
  const createTravelArrival = vi.fn(rules.createTravelArrival!);
  const game = createGameModule(content, {
    ...rules,
    createTravelArrival,
    estimateTravel: () => ({ durationDays: 600, advanceDays: 600, fuelResourceId: 'antimatter', fuelUnits: 1 }),
  });
  const store = createAppStore(game);
  store.getState().startGame(startId);
  const snapshot = () => store.getState().captureSaveSnapshot();
  const world = () => store.getState().world!;
  const resources = () => selectPlayerEntity(world()).inventory.resources;
  const initial = snapshot();
  store.getState().restoreSaveSnapshot({
    ...initial,
    world: {
      ...initial.world,
      construction: {
        ...initial.world.construction!,
        plans: initial.world.construction!.plans.map((_, index) => types[index] ?? null),
      },
    },
  });
  types.forEach((type, index) => {
    const view = selectConstructionView(store.getState(), game)!;
    const intent = createStartConstructionIntent(view, index, 'Site ' + type, null)!;
    expect(store.getState().startConstruction(intent)).toBe(true);
  });
  const prepared = snapshot();
  store.getState().restoreSaveSnapshot({ ...prepared, world: { ...prepared.world, randomState: seed } });
  function jump(destinationSystemId: number) {
    store.getState().selectDestination({ destinationSystemId });
    const origin = world();
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(arrival).not.toBeNull();
    store.getState().finishTravel(arrival);
    const report = travelReport(createTravelPresentation(origin, arrival, game, null, 1, 0));
    layoutHudText(travelContent.field, report, travelContent.font);
    const messages = arrival.arrivalNotices!.map(notice => notice.message);
    expect(report.endsWith('\n' + messages.join('\n'))).toBe(true);
    return { origin, arrival, messages };
  }
  return { store, world, snapshot, resources, jump, createTravelArrival };
}

describe('BM1 arrival production', () => {
  it('settles positive, zero and signed Bar deltas in construction order', () => {
    const { jump, world } = setup([75, 76, 89]);
    const { messages } = jump(12);
    expect(messages.slice(0, 9)).toEqual([
      'Station Site 75, a Trade Station in the Earth system has completed construction.',
      'Population has increased on the planet Earth by 1 billion.',
      'Strength has increased on the planet Earth by 100.',
      'Station Site 76, a Bar in the Earth system has completed construction.',
      'Population has increased on the planet Earth by -2 billion.',
      'Strength has increased on the planet Earth by 0.',
      'Station Site 89, a Subspace Comm in the Earth system has completed construction.',
      'Population has increased on the planet Earth by 0 billion.',
      'Strength has increased on the planet Earth by 0.',
    ]);
    expect(messages.at(-1)).toBe(footer);
    expect(world().production?.population.find(row => row.systemId === 1)?.populationBillions).toBe(
      home.initialPopulationBillions - 1
    );
    expect(world().lifecycle.systemStrength.find(row => row.systemId === 1)?.value).toBe(home.initialStrength + 100);
    expect(world().construction?.stations.map(row => row.phase.kind)).toEqual(['complete', 'complete', 'complete']);
  });

  it('draws below five for ore before the existing placement draw', () => {
    const { jump, resources, createTravelArrival } = setup([78]);
    const before = resources().deuranium!;
    const draw = nextRandomInteger(afterPlanetChecks(seed), 5);
    const { arrival, messages } = jump(12);
    expect(draw.value).toBe(3);
    expect(arrival.production?.oreYield).toBe(3);
    expect(resources().deuranium).toBe(before + 3);
    expect(messages.slice(-2)).toEqual(['Your ore stations have processed  3 tons of deuranium.', footer]);
    expect(createTravelArrival).toHaveBeenCalledTimes(1);
    expect(createTravelArrival).toHaveBeenLastCalledWith(expect.objectContaining({ randomState: draw.state }));
    expect(createTravelArrival.mock.results[0]!.value.randomState).toBe(nextRandomInteger(draw.state, 3).state);
  });

  it('lets a later non-ore completion erase the ore payout without erasing its draw', () => {
    const { jump, resources, createTravelArrival } = setup([78, 76]);
    const before = resources().deuranium;
    const { arrival, messages } = jump(12);
    expect(arrival.production?.oreYield).toBe(0);
    expect(resources().deuranium).toBe(before);
    expect(messages.some(message => message.includes('processed'))).toBe(false);
    expect(createTravelArrival).toHaveBeenLastCalledWith(
      expect.objectContaining({ randomState: nextRandomInteger(afterPlanetChecks(seed), 5).state })
    );
  });

  it('re-credits carried ore after restore and never repeats a prior station completion', () => {
    const { jump, resources, world, snapshot, store, createTravelArrival } = setup([78]);
    jump(12);
    const saved = snapshot();
    const expectedOre = saved.world.production!.oreYield;
    const balance = resources().deuranium!;
    const strength = world().lifecycle.systemStrength;
    const population = world().production!.population;
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(saved)));
    expect(world()).toEqual(saved.world);
    expect(resources().deuranium).toBe(balance);
    createTravelArrival.mockClear();
    const { messages } = jump(1);
    expect(messages).toEqual([`Your ore stations have processed  ${expectedOre} tons of deuranium.`, footer]);
    expect(resources().deuranium).toBe(balance + expectedOre);
    expect(world().lifecycle.systemStrength).toEqual(strength);
    expect(world().production?.population).toEqual(population);
    expect(createTravelArrival).toHaveBeenLastCalledWith(
      expect.objectContaining({ randomState: afterPlanetChecks(saved.world.randomState) })
    );
  });

  it('credits both station latinum draws together in record order, once', () => {
    const { jump, resources, snapshot, store, createTravelArrival } = setup([77, 75]);
    const before = resources().latinum!;
    const waterpark = nextRandomInteger(afterPlanetChecks(seed), 20);
    const tradeStation = nextRandomInteger(waterpark.state, 20);
    const amount = waterpark.value + tradeStation.value;
    const { messages } = jump(12);
    expect(resources().latinum).toBe(before + amount);
    expect(messages.slice(-2)).toEqual([`Your empire has generated ${amount} bars of latinum.`, footer]);
    expect(createTravelArrival).toHaveBeenLastCalledWith(expect.objectContaining({ randomState: tradeStation.state }));
    store.getState().restoreSaveSnapshot(snapshot());
    expect(jump(1).messages).toEqual([footer]);
    expect(resources().latinum).toBe(before + amount);
  });

  it('composes the production capability and emits only the footer on an empty trip', () => {
    expect(rules.production).toBe(production);
    expect(production).not.toHaveProperty('playerGovernmentId');
    const { jump, createTravelArrival } = setup();
    expect(jump(12).messages).toEqual([footer]);
    expect(createTravelArrival).toHaveBeenLastCalledWith(
      expect.objectContaining({ randomState: afterPlanetChecks(seed) })
    );
  });
});
