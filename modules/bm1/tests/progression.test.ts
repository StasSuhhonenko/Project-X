/** Source progression thresholds and dedicated-stream integration. */
import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { nextRandomInteger } from '@engine/random/seeded-random';
import { createPixiSceneDefinition } from '@engine/rendering/pixi/configuration';
import { purchaseVessel } from '@engine/simulation/features/vessel-purchase';
import { applyProgressionDelta, createProgressionState } from '@engine/simulation/model/progression-state';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import { selectProgressionView } from '@engine/ui/progression-view';
import { selectSystemStandingView } from '@engine/ui/system-standing-view';
import { createCommunicationController } from '../features/communication/ui/communication-controller';
import { canAccessHail, planetHailRefusal, requestContactHail } from '../features/contact/ui/hail-access';
import { resolveProgression } from '../features/progression/progression-rules';
import { getTravelRestriction } from '../features/travel/travel-restrictions';
import { isSourceMapFuelRefusal } from '../features/travel/ui/map/map-read-model';
import pack from '../public/game/module.json';
import spatial from '../public/game/spatial.json';
import { rules } from '../rules';
import { createStatusReadModel, galacticPrestige, statusTitle } from '../shell/hud/status-read-model';

const game = createGameModule(pack, rules);
const definition = game.definition.progression!;
const scene = createPixiSceneDefinition(game.definition, spatial);
const captain = createProgressionState(definition, 1)!;
const setup = () => {
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  return store;
};

describe('Progression rewards for accepted actions', () => {
  it.each([0, 1, 123456, 0xffffffff])('draws once for travel and repair, seed %s', randomState => {
    const draw = nextRandomInteger(randomState, 2);
    expect(
      resolveProgression({
        kind: 'travel-departure',
        progression: captain,
        randomState,
        originSystemId: 1,
        destinationSystemId: 12,
      })
    ).toEqual({
      delta: { experience: { navigation: (draw.value + 1) * 0.1 }, tallies: { explorer: 0.5 } },
      randomState: draw.state,
    });
    expect(resolveProgression({ kind: 'repair-start', progression: captain, randomState })).toEqual({
      delta: { experience: { engineering: (draw.value + 1) * 0.5 }, tallies: {} },
      randomState: draw.state,
    });
  });
  it.each(Array.from({ length: 27 }, (_, index) => index + 1))(
    'joins weapon %s independently of channel with exactly one or zero draws',
    weaponDefinitionId => {
      [0, 123456, 0xffffffff].forEach(randomState => {
        const extent = weaponDefinitionId === 25 ? 5 : 2;
        const offset = weaponDefinitionId <= 10 || weaponDefinitionId === 25 ? 1 : 0;
        const listed = weaponDefinitionId <= 19 || weaponDefinitionId === 25 || weaponDefinitionId === 26;
        const draw = nextRandomInteger(randomState, extent);
        (['primary', 'special'] as const).forEach(channel => {
          const result = resolveProgression({
            kind: 'weapon-fire',
            progression: captain,
            randomState,
            weaponDefinitionId,
            channel,
          });
          expect(result).toEqual(
            listed
              ? {
                  delta: { experience: { tactical: (draw.value + offset) * 0.01 }, tallies: {} },
                  randomState: draw.state,
                }
              : null
          );
          expect(captain.randomState).toBe(createProgressionState(definition, 1)!.randomState);
        });
      });
    }
  );
});

describe('Progression displays and access checks', () => {
  it('routes planet requests through geometry then access, and selected repeat requests through the same dispatcher', () => {
    const player = {
      headingDegrees: 0,
      x: 298.6,
      y: 195.5,
      width: 20,
      height: 20,
      boundsWidth: 20,
      boundsHeight: 20,
      zoom: 1,
    };
    const planet = {
      kind: 'planet' as const,
      id: 'entity-2',
      systemId: 1,
      relativeX: 0,
      relativeY: 0,
      strength: 100,
      populationBillions: 7,
    };
    const open = vi.fn();
    const refuse = vi.fn();
    requestContactHail(planet, { systemId: 1, value: 0 }, player, scene, open, refuse);
    expect(open).not.toHaveBeenCalled();
    expect(refuse).toHaveBeenCalledOnce();
    requestContactHail({ ...planet, relativeX: 100000 }, { systemId: 1, value: -5 }, player, scene, open, refuse);
    expect(refuse).toHaveBeenCalledOnce(); // Geometry fails silently before access.
    requestContactHail(planet, { systemId: 1, value: 0.0001 }, player, scene, open, refuse);
    expect(open).toHaveBeenLastCalledWith('planet', planet.id);
    requestContactHail(
      {
        kind: 'npc-ship',
        id: 'entity-3',
        systemId: 1,
        relativeX: 0,
        relativeY: 0,
        definitionId: 7,
        raceId: null,
        displayName: null,
        alert: 'peaceful',
        targetsPlayer: false,
      },
      { systemId: 1, value: -5 },
      player,
      scene,
      open,
      refuse
    );
    expect(open).toHaveBeenLastCalledWith('selected', 'entity-3');
  });
  it.each([32, 33, 34, 12])('shares nebula threshold with presentation for system %s', destinationSystemId => {
    [99.999, 100].forEach(navigation => {
      const context = {
        routeKind: 'map' as const,
        destinationSystemId,
        progression: { ...captain, experience: { ...captain.experience, navigation } },
        origin: { x: 0, y: 0 },
        destination: { x: 1, y: 1 },
        estimate: { durationDays: 1, advanceDays: 1, fuelResourceId: 'antimatter', fuelUnits: 0 },
        fuelBalance: 100,
        fuelEfficiency: 1,
      };
      expect(rules.canDepart(context)).toBe(getTravelRestriction(destinationSystemId, navigation) === null);
      expect(isSourceMapFuelRefusal('departure', 'rule-refused', destinationSystemId, navigation)).toBe(
        getTravelRestriction(destinationSystemId, navigation) === null
      );
    });
  });
  it.each([0, -5, 0.0001])('uses frozen standing for hail access at %s', value => {
    const store = setup();
    const save = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot({
      ...save,
      world: {
        ...save.world,
        lifecycle: {
          ...save.world.lifecycle,
          systemStanding: save.world.lifecycle.systemStanding.map(entry =>
            entry.systemId === 1 ? { ...entry, value } : entry
          ),
        },
      },
    });
    const standing = selectSystemStandingView(store.getState());
    expect(Object.isFrozen(standing)).toBe(true);
    const planet = {
      kind: 'planet' as const,
      id: 'entity-2',
      systemId: 1,
      relativeX: 0,
      relativeY: 0,
      strength: 100,
      populationBillions: 7,
    };
    expect(canAccessHail(planet, standing)).toBe(value > 0);
    expect(
      canAccessHail(
        {
          kind: 'npc-ship',
          id: 'entity-3',
          systemId: 1,
          relativeX: 0,
          relativeY: 0,
          definitionId: 7,
          raceId: null,
          displayName: null,
          alert: 'peaceful',
          targetsPlayer: false,
        },
        standing
      )
    ).toBe(true);
    expect(canAccessHail(planet, { systemId: 12, value: 100 })).toBe(false);
    const scan = planetHailRefusal(planet, game.definition as Parameters<typeof planetHailRefusal>[1]);
    expect(scan).toContain('Planet Name: Earth\nGovernment:');
    expect(scan).toContain('\nPopulation: 7 billion\nStrength: 100');
    const communication = createCommunicationController(null);
    communication.showScan(scan);
    expect(communication.getSnapshot().report?.message).toBe(scan);
    expect(communication.getSnapshot().observed).toBe(0);
  });
  it('floors skills in declared source order and exactly terminates exp2 lines', () => {
    const experience = Object.fromEntries(definition.skills.map((skill, index) => [skill.id, index + 0.999]));
    expect(createStatusReadModel(definition, { ...captain, experience }, [], 0, 0, 0)).toEqual({
      exp1: '0\n1\n2\n3\n4\n5\n6',
      exp2: '0%\nInsignificant\n0\n0\n0 billion\n',
    });
    expect(createStatusReadModel(definition, captain, [{ systemId: 1, value: -0.5 }], 2, 3, 5).exp2).toBe(
      '-1%\nGalactic Criminal\n2\n3\n5 billion\n'
    );
  });
  it.each([
    [10, 0, 0, 'Insignificant'],
    [10.5, 0, 0, 'Trader'],
    [10.5, 100, 0, 'Trader'],
    [10.5, 100.5, 0, 'Galactic Hero'],
    [10.5, -0.5, 0, 'Galactic Criminal'],
    [10.5, 101, 5, 'Galactic Hero'],
    [10.5, -1, 5.1, 'Colonist'],
    [0, 0, 15, 'Leader'],
    [0, 0, 25, 'Governor'],
    [0, 0, 35, 'Head of State'],
    [0, 0, 45, 'Emperor'],
    [0, 0, 55, 'Galactic Emperor'],
  ] as const)('selects title with tally %s prestige %s population %s', (tally, prestige, population, expected) => {
    expect(
      statusTitle(
        definition,
        { ...captain, tallies: { ...captain.tallies, trader: tally, merchant: tally } },
        prestige,
        population
      )
    ).toBe(expected);
  });
  it('keeps the fixed55 divisor and floors after the entire sum', () => {
    expect(
      galacticPrestige([
        { systemId: 1, value: 54.9 },
        { systemId: 55, value: 0.2 },
        { systemId: 56, value: 10000 },
      ])
    ).toBe(1);
    expect(galacticPrestige([{ systemId: 1, value: 100 }])).toBe(1);
    expect(galacticPrestige([])).toBe(0);
  });
});

describe('Progression across travel, ship purchase and saves', () => {
  it('publishes arrival/navigation/Explorer together, then retains them across save/restore', () => {
    const store = setup();
    const save = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot({
      ...save,
      world: {
        ...save.world,
        entities: save.world.entities.map(entity =>
          entity.kind === 'player-ship'
            ? {
                ...entity,
                inventory: { ...entity.inventory, resources: { ...entity.inventory.resources, antimatter: 10 } },
              }
            : entity
        ),
      },
    });
    store.getState().selectDestination({ destinationSystemId: 12 });
    const before = store.getState().world!;
    let publications = 0;
    const stop = store.subscribe(state => {
      publications++;
      expect(selectPlayerEntity(state.world!).location.systemId).toBe(12);
      expect(state.world!.progression!.tallies.explorer).toBe(0.5);
    });
    const arrival = store.getState().travelToSelectedDestination()!;
    stop();
    expect(publications).toBe(1);
    const draw = nextRandomInteger(before.progression!.randomState, 2);
    expect(arrival.progression!.experience.navigation).toBe((draw.value + 1) * 0.1);
    expect(arrival.progression!.randomState).toBe(draw.state);
    store.getState().finishTravel(arrival);
    const snapshot = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(snapshot)));
    expect(store.getState().world!.progression).toEqual(arrival.progression);
    const view = selectProgressionView(store.getState())!;
    expect(Object.isFrozen(view.captain!.experience)).toBe(true);
    expect(Object.isFrozen(view.systemStanding)).toBe(true);
  });
  it('retains nonzero captain experience and tallies through a vessel purchase', () => {
    const store = setup();
    const world = applyProgressionDelta(
      store.getState().world!,
      { experience: { navigation: 100.1 }, tallies: { explorer: 20.5 } },
      definition
    );
    const next = purchaseVessel(world, game, 7);
    expect(next).not.toBe(world);
    expect(next.progression).toEqual(world.progression);
  });
});
