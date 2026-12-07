import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { selectGovernmentScanFacts } from '../../src/features/governments/crowning';
import { assignSystemGovernments, selectGovernmentCensus } from '../../src/features/governments/governments';
import { settleProductionArrival } from '../../src/features/production/production';
import { selectRouteView } from '../../src/features/travel/route-view';
import type { GameRules } from '../../src/simulation/contracts/game-rules';
import { createLifecycleDefinitions, prepareActorHit } from '../../src/simulation/features/lifecycle-hit';
import { submitTextCommand } from '../../src/simulation/features/text-command';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { createGovernmentFixture } from '../fixtures/governments-module';

describe('current government census', () => {
  it('shares sorted current facts with crown, command and route readers without granting travel rights', () => {
    const base = createGovernmentFixture();
    const command = vi.fn<NonNullable<GameRules['resolveTextCommand']>>(() => null);
    const game = createGameModule(base.definition, { ...base.rules, resolveTextCommand: command });
    const store = createAppStore(game);
    store.getState().startGame('surveyor');
    const world = assignSystemGovernments(store.getState().world!, game, [
      { systemId: 73, governmentId: 2, opposingGovernmentId: 71, classificationId: 202 },
      { systemId: 2, classificationId: 202 },
    ]);
    const census = selectGovernmentCensus(world, game);
    expect(census.map(row => row.systemId)).toEqual([1, 2, 3, 4, 73]);
    expect(census.at(-1)).toEqual({
      systemId: 73,
      governmentId: 2,
      opposingGovernmentId: 71,
      classificationId: 202,
      standing: 0,
    });
    expect(Object.isFrozen(census)).toBe(true);
    expect(census.every(Object.isFrozen)).toBe(true);
    expect(selectGovernmentScanFacts(world, game).systems).toEqual(census);
    submitTextCommand(world, game, { text: 'inspect' });
    expect(command.mock.calls.at(-1)?.[0].systems).toEqual(census);
    const route = selectRouteView({ ...store.getState(), world }, game)!;
    expect(route.governments?.find(row => row.systemId === 73)).toMatchObject({
      ...census.at(-1),
      populationBillions: null,
      strength: null,
    });
    expect(route.destinations.map(row => row.systemId)).toEqual([1, 2, 3, 4]);
    expect(route.governments?.find(row => row.systemId === 2)).toMatchObject({
      classificationId: 202,
      populationBillions: null,
      strength: null,
    });
    expect(route.governments?.find(row => row.systemId === 1)?.populationBillions).not.toBeNull();
  });

  it('supplies arrival policies with the census while keeping planet facts spatial', () => {
    const base = createGovernmentFixture();
    const settleArrival = vi.fn(base.rules.production!.settleArrival);
    const game = createGameModule(base.definition, { ...base.rules, production: { settleArrival } });
    const store = createAppStore(game);
    store.getState().startGame('surveyor');
    const world = assignSystemGovernments(store.getState().world!, game, [{ systemId: 73, governmentId: 2 }]);
    settleProductionArrival(
      world,
      { ...game, lifecycle: game.definition.lifecycle },
      {
        originSystemId: 1,
        destinationSystemId: 2,
        durationDays: 0,
        advanceDays: 0,
      }
    );
    const facts = settleArrival.mock.calls[0]![0];
    expect(facts.governmentCensus).toEqual(selectGovernmentCensus(world, game));
    expect(facts.systems.map(row => row.systemId)).toEqual([1, 2, 3, 4]);
  });

  it('supplies death policies with current additional owners from the same census', () => {
    const base = createGovernmentFixture();
    const resolveLifecycleHit = vi.fn<NonNullable<GameRules['resolveLifecycleHit']>>(() => null);
    const game = createGameModule(base.definition, {
      ...base.rules,
      resolveLifecycleHit,
      createVisitEncounter: facts => ({
        randomState: facts.randomState,
        ships: [
          {
            definitionId: 1,
            governmentId: 1,
            name: 'Survey traffic',
            position: facts.playerPosition,
            initialTarget: { kind: 'planet' },
          },
        ],
      }),
    });
    const store = createAppStore(game);
    store.getState().startGame('surveyor');
    const world = assignSystemGovernments(store.getState().world!, game, [{ systemId: 73, governmentId: 2 }]);
    const target = world.entities.find(row => row.kind === 'npc-ship')!;
    prepareActorHit(
      world,
      target.id,
      { kind: 'player' },
      1,
      game.catalog.getWeaponDefinition(101)!,
      selectPlayerEntity(world).location.position,
      1,
      game.rules,
      createLifecycleDefinitions(game.catalog),
      game.definition.systems,
      game.definition.lifecycle
    );
    expect(resolveLifecycleHit.mock.calls[0]?.[0].systemGovernments).toEqual(selectGovernmentCensus(world, game));
  });
});
