import { describe, expect, it, vi } from 'vitest';
import { boarding } from '../../modules/demo/boarding-rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { crownAtSurface } from '../../src/features/governments/crowning';
import { assignSystemGovernments } from '../../src/features/governments/governments';
import type { CrowningFacts, GovernmentRules } from '../../src/features/governments/governments-rules';
import { settleVictory } from '../../src/features/governments/victory';
import { transportToSurface } from '../../src/features/missions/missions';
import { transport } from '../../src/simulation/features/transport';
import { replacePlayerVessel } from '../../src/simulation/features/vessel-replacement';
import { createEncounterActor } from '../../src/simulation/model/encounter-actor';
import { publishPlayerNotice } from '../../src/simulation/model/player-feedback';
import { parseWorldState, selectPlayerEntity } from '../../src/simulation/model/world-state';
import { createGovernmentFixture, surveyGovernments } from '../fixtures/governments-module';
import { missionSession, withCargo } from '../fixtures/missions';

function settlement(overrides: Partial<GovernmentRules> = {}) {
  const base = createGovernmentFixture();
  const game = createGameModule(base.definition, {
    ...base.rules,
    missions: undefined,
    boarding: undefined,
    transport: { canReachSurface: () => true },
    governments: {
      ...surveyGovernments,
      colonise: facts => ({
        outcome: 'claimed',
        randomState: facts.randomState + 1,
        notice: 'District settled.',
        effects: [
          { kind: 'assignGovernment', assignment: { systemId: facts.systemId, governmentId: 71 } },
          { kind: 'setStanding', value: 8 },
        ],
      }),
      ...overrides,
    },
  });
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  const source = store.getState().world!;
  const world = assignSystemGovernments(
    source,
    game,
    game.definition.systems.filter(row => row.id !== 1).map(row => ({ systemId: row.id, governmentId: 71 }))
  );
  return { game, store, world };
}

describe('player notice publication', () => {
  it('increments only the player notice and rejects malformed or exhausted output', () => {
    const { world } = settlement();
    const next = publishPlayerNotice(world, { code: 'surface-mission', message: 'First.' });
    const again = publishPlayerNotice(next, { code: 'ship-boarded', message: 'Second.' });
    expect(selectPlayerEntity(again).feedback.notice).toEqual({
      code: 'ship-boarded',
      message: 'Second.',
      sequence: 2,
    });
    expect(again.entities.filter(row => row.kind !== 'player-ship')).toEqual(
      world.entities.filter(row => row.kind !== 'player-ship')
    );
    expect(() => publishPlayerNotice(world, { code: 'INVALID', message: '' })).toThrow();
    const full = parseWorldState({
      ...next,
      entities: next.entities.map(row =>
        row.kind !== 'player-ship'
          ? row
          : {
              ...row,
              feedback: { ...row.feedback, notice: { ...row.feedback.notice!, sequence: Number.MAX_SAFE_INTEGER } },
            }
      ),
    });
    expect(() => publishPlayerNotice(full, { code: 'surface-mission', message: 'Overflow.' })).toThrow('exhausted');
    expect(selectPlayerEntity(world).feedback.notice).toBeNull();
  });
});

describe('Transport surface settlement', () => {
  it('crowns only after an away mission has settled, including fallback, never after delivery', () => {
    const crown = vi.fn((facts: CrowningFacts) => ({
      assignment: { systemId: facts.systemId, governmentId: 2, classificationId: 101 },
      standing: { systemId: facts.systemId, value: 9 },
      progression: { experience: {}, tallies: { journeys: 2 } },
      notice: 'Charter ratified.',
    }));
    const { game, world } = missionSession(
      {
        resolveSurfaceMission: ({ missionIndex }) => ({
          message: 'Mission settled.',
          standingDelta: missionIndex === 0 ? 0 : 3,
        }),
      },
      {
        governments: { classificationIds: [101], classifyEntry: () => 101, crown },
        resolveProgression: event =>
          event.kind === 'surface-mission'
            ? {
                delta: { experience: { fieldcraft: 1 }, tallies: {} },
                randomState: event.randomState,
              }
            : null,
      }
    );
    const next = transportToSurface(world, game, true);
    expect(crown).toHaveBeenCalledOnce();
    expect(crown.mock.calls[0]![0].standing.find(row => row.systemId === 3)?.value).toBe(
      world.lifecycle.systemStanding.find(row => row.systemId === 3)!.value + 3
    );
    expect(next.missions!.surfaceMissionIndex).toBe(0);
    expect(next.progression!.experience.fieldcraft).toBeGreaterThan(world.progression!.experience.fieldcraft!);
    expect(selectPlayerEntity(next).feedback.notice?.message).toBe('Charter ratified.');
    transportToSurface(next, game, true);
    expect(crown).toHaveBeenCalledTimes(2);
    crown.mockClear();
    transportToSurface(
      withCargo(world, [
        {
          slot: 0,
          goodsId: game.definition.commerce!.goods[0]!.id,
          tons: 1,
          contract: { destinationSystemId: 3, payout: 2 },
        },
      ]),
      game,
      true
    );
    transportToSurface(world, game, false);
    expect(crown).not.toHaveBeenCalled();
  });

  it('supplies frozen sorted current spatial/additional facts and preserves empty player names', () => {
    const crown = vi.fn((facts: CrowningFacts) => {
      expect(Object.isFrozen(facts)).toBe(true);
      expect(Object.isFrozen(facts.systems)).toBe(true);
      expect(facts.systems.every(Object.isFrozen)).toBe(true);
      expect(facts.standing.every(Object.isFrozen)).toBe(true);
      expect(facts.governments.every(Object.isFrozen)).toBe(true);
      expect(facts.systems.map(row => row.systemId)).toEqual(
        [...facts.systems.map(row => row.systemId)].sort((a, b) => a - b)
      );
      expect(facts.systems.find(row => row.systemId === 73)?.governmentId).toBe(71);
      expect(facts.playerGovernmentName).toBe('');
      return null;
    });
    const { game, world } = settlement({ crown });
    const player = selectPlayerEntity(world);
    const named = parseWorldState({
      ...world,
      entities: world.entities.map(row =>
        row.id !== player.id
          ? row
          : {
              ...player,
              identity: { captainName: '', shipName: '', governmentName: '', raceId: null },
            }
      ),
    });
    expect(crownAtSurface(named, game)).toBe(named);
    expect(crown).toHaveBeenCalledOnce();
  });

  it.each(['assignment', 'standing'] as const)('rejects a crown writing a foreign %s', field => {
    const { game, world } = settlement({
      crown: facts => ({
        assignment: { systemId: field === 'assignment' ? 2 : facts.systemId, governmentId: 71 },
        standing: { systemId: field === 'standing' ? 2 : facts.systemId, value: 9 },
        progression: { experience: {}, tallies: {} },
        notice: 'Invalid crown.',
      }),
    });
    expect(() => crownAtSurface(world, game)).toThrow('active system');
  });

  it('awards after the final colony assignments, resets the vessel, and never awards twice', () => {
    const { game, world } = settlement();
    const player = selectPlayerEntity(world);
    const next = transport(world, game);
    expect(next.governmentVictory).toEqual({ governmentId: 71 });
    expect(selectPlayerEntity(next)).toMatchObject({
      id: player.id,
      definitionId: 3,
      condition: { energy: game.catalog.getShipDefinition(3)!.cargoCapacity * 2 },
      feedback: { notice: { message: 'All survey districts registered.' } },
    });
    expect(next.randomState).toBe(world.randomState + 1);
    expect(settleVictory(next, game).world).toBe(next);
    expect(world.governmentVictory).toBeUndefined();
  });

  it('discards all candidate effects on refusal and publishes only the source notice', () => {
    const { game, world } = settlement({ victory: () => ({ kind: 'refuse', notice: 'Unload first.' }) });
    const next = transport(world, game);
    expect(next).toEqual(publishPlayerNotice(world, { code: 'surface-mission', message: 'Unload first.' }));
    expect(next.randomState).toBe(world.randomState);
    expect(next.governmentVictory).toBeUndefined();
  });

  it('rolls back a delivery as well as colony effects when victory refuses', () => {
    const { game, world } = missionSession(
      {},
      {
        governments: {
          classificationIds: [101],
          classifyEntry: () => 101,
          colonise: facts => ({
            outcome: 'claimed',
            randomState: facts.randomState + 1,
            notice: 'Colony.',
            effects: [],
          }),
          victory: () => ({ kind: 'refuse', notice: 'Unload first.' }),
        },
      },
      0
    );
    const ready = withCargo(world, [
      {
        slot: 0,
        goodsId: game.definition.commerce!.goods[0]!.id,
        tons: 1,
        contract: { destinationSystemId: 3, payout: 2 },
      },
    ]);
    const reachable = { ...game, rules: { ...game.rules, transport: { canReachSurface: () => true } } };
    expect(transport(ready, reachable)).toEqual(
      publishPlayerNotice(ready, { code: 'surface-mission', message: 'Unload first.' })
    );
  });

  it('does not check victory for a notice-only colony result or an absent hook', () => {
    const victory = vi.fn(() => null);
    const { game, world } = settlement({
      victory,
      colonise: facts => ({ outcome: 'notice', randomState: facts.randomState, notice: 'No claim.', effects: [] }),
    });
    transport(world, game);
    expect(victory).not.toHaveBeenCalled();
    expect(settleVictory(world, { ...game, rules: { ...game.rules, governments: undefined } }).world).toBe(world);
    expect(crownAtSurface(world, { ...game, rules: { ...game.rules, governments: undefined } })).toBe(world);
  });

  it.each(['unknown-government', 'unknown-vessel', 'unknown-refill'] as const)(
    'rejects %s without publishing the colony or marker',
    failure => {
      const { store, world } = settlement({
        victory: facts => ({
          kind: 'award',
          governmentId: failure === 'unknown-government' ? 999 : 71,
          notice: 'Award.',
          refit: {
            vesselDefinitionId: failure === 'unknown-vessel' ? 999 : 3,
            energy: 7,
            motion: facts.player.motion,
            rotationDegrees: 0,
            resetCloak: true,
            refill: failure === 'unknown-refill' ? { resourceId: 'missing', units: 10 } : null,
          },
        }),
      });
      const save = store.getState().captureSaveSnapshot();
      store.getState().restoreSaveSnapshot({ ...save, world });
      const before = store.getState().world;
      expect(() => store.getState().transportToSurface()).toThrow();
      expect(store.getState().world).toBe(before);
    }
  );

  it('retains the old vessel when an award has no refit', () => {
    const { game, world } = settlement({
      victory: () => ({ kind: 'award', governmentId: 71, notice: 'Registered.', refit: null }),
    });
    const next = transport(world, game);
    expect(next.governmentVictory).toEqual({ governmentId: 71 });
    expect(selectPlayerEntity(next)).toEqual({
      ...selectPlayerEntity(world),
      feedback: selectPlayerEntity(next).feedback,
    });
  });

  it('rejects overcapacity in the shared writer even if the policy approves', () => {
    const { game, world } = settlement();
    const large = withCargo(world, [
      { slot: 0, goodsId: game.definition.commerce!.goods[0]!.id, tons: 10000, contract: null },
    ]);
    expect(() =>
      replacePlayerVessel(large, game, {
        vesselDefinitionId: 3,
        energy: 7,
        motion: selectPlayerEntity(world).motion,
        rotationDegrees: 0,
        resetCloak: true,
        refill: null,
      })
    ).toThrow('hold');
  });
  it.each([false, true])('settles boarding after victory and discards a late invalid boarding result (%s)', invalid => {
    const base = settlement();
    const resolve = vi.fn((context: import('../../src/simulation/contracts/boarding-rules').BoardingContext) => ({
      randomState: context.randomState,
      standingDelta: 0,
      message: 'Boarding wins.',
      outcome: { kind: 'pillage' as const, resourceId: invalid ? 'missing' : 'credits', amount: 1 },
      selfDestruct: true,
    }));
    const game = createGameModule(base.game.definition, {
      ...base.game.rules,
      boarding: {
        ...boarding,
        assessBoarding: () => ({ eligible: true, inBeamRange: true }),
        resolveBoarding: resolve,
      },
    });
    const player = selectPlayerEntity(base.world);
    const actor = createEncounterActor(
      base.world.nextEntitySequence,
      player.location.systemId,
      game.catalog.getShipDefinition(1)!,
      1,
      { name: 'Archive Moth', raceId: 1 },
      { position: player.location.position, rotationDegrees: 0 },
      player.id
    );
    const world = parseWorldState({
      ...base.world,
      nextEntitySequence: base.world.nextEntitySequence + 1,
      selectedTargetEntityId: actor.id,
      specialActorSlots: [...base.world.specialActorSlots, actor.id],
      entities: [...base.world.entities, { ...actor, condition: { hull: 1, shields: 0 } }],
    });
    const before = JSON.stringify(world);
    if (invalid) {
      expect(() => transport(world, game)).toThrow('undeclared resource');
      expect(JSON.stringify(world)).toBe(before);
      expect(world.governmentVictory).toBeUndefined();
      return;
    }
    const next = transport(world, game);
    expect(selectPlayerEntity(next).feedback.notice?.message).toBe('Boarding wins.');
    expect(next.governmentVictory).toEqual({ governmentId: 71 });
    expect(selectPlayerEntity(next).definitionId).toBe(3);
    expect(resolve.mock.calls[0]![0].playerVessel.id).toBe(3);
  });

  it('checks every default weapon before applying a replacement', () => {
    const { game, world } = settlement();
    const vessel = game.catalog.getShipDefinition(3)!;
    const invalid = {
      ...game,
      catalog: {
        ...game.catalog,
        getShipDefinition: () => ({ ...vessel, startingWeaponIds: [101, 999, null] as const }),
      },
    };
    expect(() =>
      replacePlayerVessel(world, invalid, {
        vesselDefinitionId: 3,
        energy: 7,
        motion: selectPlayerEntity(world).motion,
        rotationDegrees: 0,
        resetCloak: true,
        refill: null,
      })
    ).toThrow('weapon');
  });
});
