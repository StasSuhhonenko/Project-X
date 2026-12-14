import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { selectSystemGovernments } from '@engine/features/governments/governments';
import { settleProductionArrival } from '@engine/features/production/production';
import { purchaseResource } from '@engine/features/trade/resource-purchase';
import { sellResource } from '@engine/features/trade/resource-sale';
import { selectRouteView } from '@engine/features/travel/route-view';
import { nextRandomInteger } from '@engine/random/seeded-random';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import { selectPlanetContactView } from '@engine/ui/contact-view';
import { constructionDestinationNames } from '../features/construction/construction-rules';
import { createContactReadModel } from '../features/contact/ui/contact-read-model';
import { planetHailRefusal } from '../features/contact/ui/hail-access';
import pack from '../public/game/module.json';
import { rules } from '../rules';

const game = createGameModule(pack, {
  ...rules,
  estimateTravel: () => ({ durationDays: 600, advanceDays: 600, fuelResourceId: 'antimatter', fuelUnits: 1 }),
});

/** Search the real stream, including the 55 planet checks before fleet work.
 * Earth is the only entered planet; missing its attack avoids station draws. */
function fleetSeed(accept: (state: number) => boolean) {
  for (let seed = 1; seed < 5_000_000; seed++) {
    const first = nextRandomInteger(seed, 20);
    if (first.value === 1) continue;
    const state = Array.from({ length: 54 }).reduce<number>(state => nextRandomInteger(state, 20).state, first.state);
    if (accept(state)) return seed;
  }
  throw Error('No seed found for the fleet scenario.');
}

function setup(latinum: number, trade = false) {
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  const saved = store.getState().captureSaveSnapshot();
  const player = selectPlayerEntity(saved.world);
  store.getState().restoreSaveSnapshot({
    ...saved,
    world: {
      ...saved.world,
      entities: saved.world.entities.map(entity =>
        entity.id === player.id
          ? {
              ...player,
              inventory: {
                ...player.inventory,
                resources: { ...player.inventory.resources, latinum, antimatter: 1000 },
              },
            }
          : entity
      ),
      lifecycle: {
        ...saved.world.lifecycle,
        systemStanding: saved.world.lifecycle.systemStanding.map(row => ({ ...row, value: 0 })),
      },
      fleet: {
        nextOwnedShipSequence: 3,
        deployments: [],
        ships: [trade ? 2 : 12, 2].map((systemId, index) => ({
          id: `owned-${index + 1}`,
          definitionId: 7,
          name: index === 0 ? 'Kestrel' : 'Heron',
          raceId: null,
          systemId,
          missionId: trade && index === 0 ? '1' : null,
        })),
      },
    },
  });
  const world = () => store.getState().world!;
  const balance = () => selectPlayerEntity(world()).inventory.resources.latinum;
  function setSeed(randomState: number) {
    const snapshot = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot({ ...snapshot, world: { ...snapshot.world, randomState } });
  }
  function jump(destinationSystemId: number) {
    store.getState().selectDestination({ destinationSystemId });
    const arrival = store.getState().travelToSelectedDestination();
    expect(arrival).not.toBeNull();
    store.getState().finishTravel(arrival!);
    return arrival!.arrivalNotices!.map(row => row.message);
  }
  function reload() {
    const saved = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(saved)));
    expect(world()).toEqual(saved.world);
  }
  return { store, world, balance, setSeed, jump, reload };
}

describe('BM1 complete arrival settlement', () => {
  it('reveals Patrol map facts remotely, persists discovery and uses it on later arrivals and first entry', () => {
    const { store, world, setSeed, jump, reload } = setup(10000);
    const saved = store.getState().captureSaveSnapshot();
    const authored = game.definition.systems.find(row => row.id === 2)!;
    store.getState().restoreSaveSnapshot({
      ...saved,
      world: {
        ...saved.world,
        governments: [...saved.world.governments!, { systemId: 2, governmentId: 16, classificationId: 3 }],
        lifecycle: {
          ...saved.world.lifecycle,
          systemStanding: saved.world.lifecycle.systemStanding.map(row =>
            row.systemId === 2 ? { ...row, value: 100 } : row
          ),
        },
        fleet: {
          ...saved.world.fleet!,
          ships: saved.world.fleet!.ships.map((row, index) => (index === 0 ? { ...row, missionId: '2' } : row)),
        },
      },
    });
    expect(selectRouteView(store.getState(), game)!.governments!.find(row => row.systemId === 2)).toMatchObject({
      populationBillions: null,
      strength: null,
    });
    setSeed(
      fleetSeed(state => {
        const roll = nextRandomInteger(state, 10);
        return roll.value === 1 && nextRandomInteger(roll.state, 50).value === 1;
      })
    );
    const before = world();
    jump(12);
    expect(world().production!.population.find(row => row.systemId === 2)?.populationBillions).toBe(
      authored.initialPopulationBillions
    );
    expect(selectSystemGovernments(world(), authored)).toEqual({
      governmentId: authored.governmentId,
      opposingGovernmentId: authored.opposingGovernmentId,
    });
    expect(world().lifecycle.systemStrength.find(row => row.systemId === 2)).toEqual(
      before.lifecycle.systemStrength.find(row => row.systemId === 2)
    );
    expect(selectPlayerEntity(world()).location.systemId).toBe(12);
    expect(selectRouteView(store.getState(), game)!.governments!.find(row => row.systemId === 2)).toMatchObject({
      populationBillions: authored.initialPopulationBillions,
      strength: authored.initialStrength,
      classificationId: 2,
    });
    reload();

    // On the next arrival Orion is eligible for attacks although the player has
    // never entered it. Pin its attack draw without changing the saved world.
    let attackSeed = 1;
    while (
      nextRandomInteger(attackSeed, 20).value === 1 ||
      nextRandomInteger(nextRandomInteger(attackSeed, 20).state, 20).value !== 1
    )
      attackSeed++;
    const next = settleProductionArrival({ ...world(), randomState: attackSeed }, game, {
      originSystemId: 12,
      destinationSystemId: 1,
      durationDays: 0,
      advanceDays: 0,
    });
    expect(
      next.arrivalNotices!.some(row => row.code === 'planet-attacked' && row.message.includes(authored.name))
    ).toBe(true);

    // A changed population distinguishes preservation from resetting to defaults.
    const discovered = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot({
      ...discovered,
      world: {
        ...discovered.world,
        production: {
          ...discovered.world.production!,
          population: discovered.world.production!.population.map(row =>
            row.systemId === 2 ? { ...row, populationBillions: 1.25 } : row
          ),
        },
        fleet: {
          ...discovered.world.fleet!,
          ships: discovered.world.fleet!.ships.map(row => ({ ...row, missionId: null })),
        },
      },
    });
    jump(2);
    expect(world().production!.population.find(row => row.systemId === 2)?.populationBillions).toBe(1.25);
    expect(world().governments!.find(row => row.systemId === 2)?.classificationId).toBe(2);
    reload();
  });

  it('collects and reports only the available 21 bars despite much larger assessed upkeep', () => {
    const { world, balance, setSeed, jump, reload } = setup(21);
    setSeed(fleetSeed(() => true));
    const messages = jump(12);
    expect(messages).toEqual([
      'Your fleet has cost you 21 bars of latinum in maintenance.',
      'No other events have occured.',
    ]);
    expect(balance()).toBe(0);
    expect(world().fleet!.ships).toHaveLength(2);
    expect(world().fleet!.deployments.map(row => row.ownedShipId)).toEqual(['owned-1']);
    reload();
    expect(balance()).toBe(0);
  });

  it('credits Trade before the next ship checks defection and enters using final fleet locations', () => {
    const { world, balance, setSeed, jump, reload } = setup(15, true);
    const capacity = game.catalog.getShipDefinition(7)!.cargoCapacity;
    let profit = 0;
    setSeed(
      fleetSeed(state => {
        const roll = nextRandomInteger(state, 10);
        if (roll.value !== 1) return false;
        const cargo = nextRandomInteger(roll.state, capacity);
        const multiplier = nextRandomInteger(cargo.state, 10);
        const destination = nextRandomInteger(multiplier.state, 50);
        profit = cargo.value * (multiplier.value + 1);
        return profit > 5 && destination.value === 11;
      })
    );
    const messages = jump(12);
    expect(messages[0]).toContain(`Kestrel in the ${constructionDestinationNames[2]} system has defected`);
    expect(messages[1]).toBe(
      `The Kestrel reports profit of ${profit} bars of latinum from a trade mission to the Vulcan system.`
    );
    expect(messages.some(message => message.includes('Heron') && message.includes('defected'))).toBe(false);
    expect(messages).toContain(`Your fleet has cost you ${15 + profit} bars of latinum in maintenance.`);
    expect(balance()).toBe(0);
    expect(world().fleet!.ships.map(row => [row.id, row.systemId])).toEqual([
      ['owned-1', 12],
      ['owned-2', 2],
    ]);
    expect(world().fleet!.deployments.map(row => row.ownedShipId)).toEqual(['owned-1']);
    reload();
    expect(balance()).toBe(0);
    expect(world().fleet!.ships).toHaveLength(2);
  });
});

describe('BM1 restored current population consumers', () => {
  it.each([0, 2])('uses saved population %s for planet purchases, sales and scans', populationBillions => {
    const content = structuredClone(pack);
    // Positive saved population must also override an authored uninhabited world.
    if (populationBillions > 0) content.systems.find(row => row.id === 1)!.initialPopulationBillions = 0;
    const currentGame = createGameModule(content, rules);
    const store = createAppStore(currentGame);
    store.getState().startGame('earth-officer');
    const saved = store.getState().captureSaveSnapshot();
    const player = selectPlayerEntity(saved.world);
    const system = currentGame.definition.systems.find(row => row.id === player.location.systemId)!;
    store.getState().restoreSaveSnapshot({
      ...saved,
      world: {
        ...saved.world,
        production: { ...saved.world.production!, population: [{ systemId: system.id, populationBillions }] },
        entities: saved.world.entities.map(entity =>
          entity.id === player.id
            ? {
                ...player,
                location: { ...player.location, position: system.planet.placement.position },
                inventory: {
                  ...player.inventory,
                  resources: { ...player.inventory.resources, latinum: 5000, antimatter: 0, deuranium: 20 },
                },
              }
            : entity
        ),
      },
    });
    const world = store.getState().world!;
    const purchase = purchaseResource(world, currentGame, { resourceId: 'deuranium' });
    expect(purchase.result?.quantityUnits).toBe(populationBillions > 0 ? 1000 : 0);
    const sale = sellResource(world, currentGame, { resourceId: 'deuranium', all: false });
    expect(sale === world).toBe(populationBillions <= 0);
    const contact = selectPlanetContactView(store.getState(), currentGame.definition)!;
    expect(contact.populationBillions).toBe(populationBillions);
    expect(planetHailRefusal(contact, currentGame.definition)).toContain(`Population: ${populationBillions} billion`);
    expect(createContactReadModel(contact, currentGame.definition).texts.population).toBe(
      `Population: ${populationBillions} bil`
    );
  });
});
