/** Departure assessment shares commit policy without creating an arrival. */
import { describe, expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { assessSelectedDeparture } from '../../src/features/travel/departure-readiness';
import { travelToSelectedDestination } from '../../src/features/travel/travel';
import { selectPlayerEntity, type WorldState } from '../../src/simulation/model/world-state';

const gameModule = createGameModule(demo, rules);
function selected() {
  const store = createAppStore(gameModule);
  store.getState().startGame('surveyor');
  store.getState().selectDestination({ destinationSystemId: 2 });
  return store.getState().world!;
}
const environment = {
  systems: gameModule.definition.systems,
  vessel: gameModule.catalog.getShipDefinition(1)!,
  rules,
  resourceIds: ['credits', 'fuel'],
  daysPerMajor: gameModule.definition.calendar.daysPerMajor,
};
const resources = (world: WorldState, balances: Readonly<Record<string, number>>): WorldState => ({
  ...world,
  entities: world.entities.map(entity =>
    entity.kind === 'player-ship' ? { ...entity, inventory: { ...entity.inventory, resources: balances } } : entity
  ),
});

describe('read-only departure assessment', () => {
  it('passes the validated module-local destination ID in a frozen focused policy context', () => {
    const seen: number[] = [];
    const world = selected();
    const identityPolicy = {
      ...environment,
      rules: {
        ...rules,
        canDepart: context => {
          expect(Object.isFrozen(context)).toBe(true);
          expect(Object.keys(context).sort()).toEqual([
            'destination',
            'destinationSystemId',
            'estimate',
            'fuelBalance',
            'fuelEfficiency',
            'origin',
            'progression',
            'routeKind',
          ]);
          seen.push(context.destinationSystemId);
          return context.destinationSystemId === 2;
        },
      },
    } satisfies typeof environment;
    expect(assessSelectedDeparture(world, identityPolicy).status).toBe('ready');
    expect(travelToSelectedDestination(world, identityPolicy)).not.toBe(world);
    expect(seen).toEqual([2, 2]);
  });
  it('agrees with atomic commit and never touches arrival content while reading readiness', () => {
    const world = selected();
    const result = assessSelectedDeparture(world, environment);
    expect(result).toMatchObject({ status: 'ready', fuelBalance: 20, quote: { fuelUnits: 4, advanceDays: 7 } });
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.quote)).toBe(true);
    const unreadableArrival = environment.systems.map(system => ({
      ...system,
      get arrival(): typeof system.arrival {
        throw new Error('Arrival must only be read at commit');
      },
    }));
    expect(assessSelectedDeparture(world, { ...environment, systems: unreadableArrival }).status).toBe('ready');
    const arrival = travelToSelectedDestination(world, environment);
    expect(selectPlayerEntity(arrival).inventory.resources.fuel).toBe(16);
    expect(selectPlayerEntity(world).inventory.resources.fuel).toBe(20);
  });

  it('distinguishes absent fuel, insufficient fuel, repair and module refusal without committing', () => {
    const world = selected();
    const missing = resources(world, { credits: 250 });
    const low = resources(world, { credits: 250, fuel: 3 });
    const repairing: WorldState = {
      ...world,
      entities: world.entities.map(entity =>
        entity.kind === 'player-ship' ? { ...entity, condition: { ...entity.condition, repairing: true } } : entity
      ),
    };
    expect(assessSelectedDeparture(missing, environment).status).toBe('fuel-unavailable');
    expect(assessSelectedDeparture(low, environment).status).toBe('insufficient-fuel');
    expect(assessSelectedDeparture(repairing, environment).status).toBe('repairing');
    expect(
      assessSelectedDeparture(
        { ...repairing, selectedDestinationSystemId: null },
        {
          ...environment,
          rules: {
            ...rules,
            estimateTravel: () => {
              throw new Error('Repair must reject before quoting');
            },
          },
        }
      )
    ).toEqual({ status: 'repairing', quote: null, fuelBalance: null });
    expect(
      assessSelectedDeparture(repairing, {
        ...environment,
        rules: {
          ...rules,
          estimateTravel: () => {
            throw new Error('Repair must reject before quoting');
          },
        },
      }).status
    ).toBe('repairing');
    const refusal = { ...environment, rules: { ...rules, canDepart: () => false } };
    expect(assessSelectedDeparture(world, refusal).status).toBe('rule-refused');
    for (const [source, policy] of [
      [missing, environment],
      [low, environment],
      [repairing, environment],
      [world, refusal],
    ] as const) {
      expect(travelToSelectedDestination(source, policy)).toBe(source);
    }
  });
});
