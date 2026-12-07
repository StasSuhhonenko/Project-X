/** Independent authoritative behavior: command, movement ordering and saves. */
import { describe, expect, it, vi } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { createSaveSnapshot, parseSaveSnapshot } from '../../src/persistence/save-snapshot';
import { validateSavedSpecialEffects } from '../../src/persistence/special-effect-validation';
import type { SpecialWeaponDefinition } from '../../src/simulation/contracts/special-weapon-rules';
import { advanceWorld } from '../../src/simulation/features/advance-world';
import { commitPlayerDurability } from '../../src/simulation/features/destruction';
import { advanceSpecialEffects } from '../../src/simulation/features/special-weapons';
import { parseWorldState, selectPlayerEntity } from '../../src/simulation/model/world-state';
import type { WorldState } from '../../src/simulation/model/world-state';
import { rules } from '../fixtures/quiet-demo-rules';

const idle = { accelerate: false, decelerate: false, turnLeft: false, turnRight: false };
const pulse: SpecialWeaponDefinition = {
  kind: 'pulse',
  effectDefinitionId: 'survey-ring',
  energyDebitMultiplier: 1,
  initialCursor: null,
  policy: {
    initialScalePercent: 1000,
    growthPerTick: 10,
    fadeAfterScalePercent: 1020,
    fadePerTick: 25,
    minimumAlphaPercent: 1,
    alphaQuantumPercent: 0,
    scanCountPerTick: 9,
    resetCursorAfterScalePercent: 20,
    resetCursorAt: 0,
    engineDisableFrames: 3,
    reveal: true,
    hitFlagAmount: 0,
    playerHitFlagAmount: 0,
    standingDeltaPerOverlap: 0,
  },
};

function setup(special: SpecialWeaponDefinition = pulse) {
  const gameModule = createGameModule(demo, {
    ...rules,
    getSpecialWeapon: id => (id === 103 ? special : (rules.getSpecialWeapon?.(id) ?? null)),
    evaluatePrimaryFire: () => ({ cooldownFramesBeforeEndOfTick: 0 }),
    selectSpecialEffectSlots: ({ actorSpawnSlots }) => actorSpawnSlots,
  });
  const store = createAppStore(gameModule);
  store.getState().startGame('signal-weaver');
  const initial = store.getState().world!;
  const world = parseWorldState({
    ...initial,
    entities: initial.entities.map(entity =>
      entity.kind === 'player-ship'
        ? {
            ...entity,
            armament: { ...entity.armament, cooldownRemainingFrames: 0 },
            condition: { ...entity.condition, energy: 100 },
          }
        : entity.kind === 'npc-ship'
          ? {
              ...entity,
              location: { ...entity.location, position: selectPlayerEntity(initial).location.position },
              combat: { ...entity.combat, cloaked: true, opacity: 0 },
              specialStatus: { engineDisabledFrames: 0, hitFlag: 0 },
            }
          : entity
    ),
  });
  const tick = (state: WorldState, fire = false) =>
    advanceWorld({
      world: state,
      controls: { ...idle, firePrimary: fire },
      zoomLevels: gameModule.definition.gameplayZoomLevels,
      definitions: gameModule.catalog,
      rules: gameModule.rules,
      combatGeometry: gameModule.definition.combatGeometry,
      systems: gameModule.definition.systems,
      lifecycle: gameModule.definition.lifecycle,
    });
  return { gameModule, world, tick };
}

describe('special effects', () => {
  it('lets independently authored reset offsets include or skip the first mobile actor', () => {
    [0, 1].forEach(offset => {
      const { world, tick } = setup({
        ...pulse,
        policy: { ...pulse.policy, scanCountPerTick: 1, resetCursorAt: 'after-stations', resetCursorOffset: offset },
      });
      const scanned = tick(tick(world, true));
      const actor = scanned.entities.find(entity => entity.kind === 'npc-ship')!;
      expect(actor.specialStatus.engineDisabledFrames).toBe(offset === 0 ? 3 : 0);
    });
  });
  it('emits without immediate scans, refreshes after movement, resumes retained movement and saves continuation', () => {
    const { gameModule, world, tick } = setup();
    const emitted = tick(world, true);
    expect(emitted.specialEffects[0]).toMatchObject({ ageTicks: 0, cursor: null });
    expect(emitted.entities.find(entity => entity.kind === 'npc-ship')!.specialStatus.engineDisabledFrames).toBe(0);
    const advanced = tick(emitted);
    const npc = advanced.entities.find(entity => entity.kind === 'npc-ship')!;
    expect(npc.specialStatus).toMatchObject({ engineDisabledFrames: 3 });
    expect(npc.combat.cloaked).toBe(false);
    const restored = parseSaveSnapshot(createSaveSnapshot(advanced, 'signal-weaver', gameModule), gameModule).world;
    expect(tick(restored)).toEqual(tick(advanced));
    const stopped = tick(advanced);
    expect(stopped.entities.find(entity => entity.id === npc.id)!.location).toEqual(npc.location);
    const expired = Array.from({ length: 8 }).reduce<WorldState>(state => tick(state), stopped);
    expect(expired.specialEffects).toEqual([]);
    expect(
      expired.entities.filter(entity => entity.kind === 'npc-ship').find(entity => entity.id === npc.id)!.specialStatus
        .engineDisabledFrames
    ).toBe(0);
  });

  it('rejects forged saved pulse policy, age, cursor, and allocator', () => {
    const { gameModule, world, tick } = setup();
    const snapshot = createSaveSnapshot(tick(tick(world, true)), 'signal-weaver', gameModule);
    const mutate = (update: Record<string, unknown>) => ({
      ...snapshot,
      world: {
        ...snapshot.world,
        specialEffects: snapshot.world.specialEffects.map(effect => ({ ...effect, ...update })),
      },
    });
    expect(() => parseSaveSnapshot(mutate({ cursor: 9999999 }), gameModule)).toThrow();
    expect(() => parseSaveSnapshot(mutate({ scalePercent: 4 }), gameModule)).toThrow();
    expect(() =>
      parseSaveSnapshot(mutate({ policy: { ...pulse.policy, engineDisableFrames: 999 } }), gameModule)
    ).toThrow();
    expect(() =>
      parseSaveSnapshot({ ...snapshot, world: { ...snapshot.world, nextEntitySequence: 1 } }, gameModule)
    ).toThrow();
  });

  it('enables cloak with payment, freely disables, and rejects an unaffordable double debit atomically', () => {
    const cloak = setup({ kind: 'cloak', energyDebitMultiplier: 1 });
    const enabled = cloak.tick(cloak.world, true);
    expect(selectPlayerEntity(enabled).specialStatus.cloaked).toBe(true);
    const empty = parseWorldState({
      ...enabled,
      entities: enabled.entities.map(entity =>
        entity.kind === 'player-ship' ? { ...entity, condition: { ...entity.condition, energy: 0 } } : entity
      ),
    });
    const disabled = cloak.tick(empty, true);
    expect(selectPlayerEntity(disabled).specialStatus.cloaked).toBe(false);
    const expensive = setup({ ...pulse, energyDebitMultiplier: 2 });
    const poor = parseWorldState({
      ...expensive.world,
      entities: expensive.world.entities.map(entity =>
        entity.kind === 'player-ship' ? { ...entity, condition: { ...entity.condition, energy: 1 } } : entity
      ),
    });
    const result = expensive.tick(poor, true);
    expect(result.specialEffects).toHaveLength(0);
    expect(selectPlayerEntity(result).armament.shotSequence).toBe(0);
  });

  it('freezes fields on death and rejects nonfinite policies before a tick can publish', () => {
    const { world, tick } = setup();
    const emitted = tick(world, true);
    const dead = commitPlayerDurability(emitted, { hull: 0, shields: 0 });
    expect(() => tick(dead)).toThrow('destroyed');
    expect(dead.specialEffects).toEqual(emitted.specialEffects);
    expect(() => setup({ ...pulse, policy: { ...pulse.policy, growthPerTick: Infinity } })).toThrow();
  });

  it('settles fields in allocation order and records area hit flags without inventing damage', () => {
    const { gameModule, world, tick } = setup();
    const emitted = tick(world, true);
    const first = emitted.specialEffects[0]!;
    if (first.kind !== 'pulse') throw Error('Expected authored pulse');
    const initialStanding = emitted.lifecycle.systemStanding.find(entry => entry.systemId === 3)!.value;
    const changed = parseWorldState({
      ...emitted,
      tick: emitted.tick + 1,
      nextEntitySequence: emitted.nextEntitySequence + 1,
      specialEffects: [
        { ...first, ageTicks: 1, policy: { ...first.policy, engineDisableFrames: 2 } },
        {
          ...first,
          id: `entity-${emitted.nextEntitySequence}`,
          ageTicks: 1,
          policy: {
            ...first.policy,
            engineDisableFrames: 7,
            hitFlagAmount: 100,
            playerHitFlagAmount: 10,
            standingDeltaPerOverlap: -1,
          },
        },
      ],
    });
    const settled = advanceSpecialEffects(changed, gameModule.rules, gameModule.definition.combatGeometry);
    const beforeNpc = emitted.entities.find(entity => entity.kind === 'npc-ship')!;
    const afterNpc = settled.entities
      .filter(entity => entity.kind === 'npc-ship')
      .find(entity => entity.id === beforeNpc.id)!;
    expect(afterNpc.specialStatus).toMatchObject({ engineDisabledFrames: 7, hitFlag: 100 });
    expect(afterNpc.condition).toEqual(beforeNpc.condition);
    expect(selectPlayerEntity(settled).specialStatus.hitFlag).toBe(10);
    expect(selectPlayerEntity(settled).condition).toEqual(selectPlayerEntity(emitted).condition);
    expect(settled.lifecycle.systemStanding.find(entry => entry.systemId === 3)!.value).toBeLessThan(initialStanding);
  });

  it('resets tractor speed after movement on its cadence and never reacquires a missing target', () => {
    const { world, gameModule } = setup({
      kind: 'tractor',
      effectDefinitionId: 'survey-tether',
      energyDebitMultiplier: 1,
      firstResetAgeTicks: 1,
      resetIntervalTicks: 1,
      resetCount: 2,
      maximumAgeTicks: 4,
    });
    const npc = world.entities.find(entity => entity.kind === 'npc-ship')!;
    const selected = parseWorldState({ ...world, selectedTargetEntityId: npc.id });
    const movement = vi.fn((actor: Parameters<typeof rules.updateNpcMovement>[0]) => ({
      randomState: 0,
      movement: {
        ...actor,
        position: { x: actor.position.x + 4, y: actor.position.y },
        motion: { ...actor.motion, speedPerFrame: 4 },
      },
    }));
    const tick = (state: WorldState, fire = false) =>
      advanceWorld({
        world: state,
        controls: { ...idle, firePrimary: fire },
        zoomLevels: [1],
        definitions: gameModule.catalog,
        rules: { ...gameModule.rules, updateNpcMovement: movement },
        combatGeometry: gameModule.definition.combatGeometry,
      });
    const emitted = tick(selected, true),
      advanced = tick(emitted);
    const moved = advanced.entities.find(entity => entity.id === npc.id)!;
    expect(moved.location.position.x).toBe(npc.location.position.x + 8);
    expect(moved.kind === 'npc-ship' && moved.motion.speedPerFrame).toBe(0);
    expect(movement).toHaveBeenCalledTimes(2);
    const missing = parseWorldState({
      ...advanced,
      selectedTargetEntityId: null,
      specialActorSlots: advanced.specialActorSlots.map(id => (id === npc.id ? null : id)),
      entities: advanced.entities.filter(entity => entity.id !== npc.id),
    });
    expect(tick(missing).specialEffects[0]).toMatchObject({ kind: 'tractor', targetEntityId: npc.id });
  });

  it('pays an accepted tractor range miss without allocating an effect', () => {
    const { world, tick } = setup({
      kind: 'tractor',
      effectDefinitionId: 'survey-tether',
      energyDebitMultiplier: 1,
      firstResetAgeTicks: 1,
      resetIntervalTicks: 1,
      resetCount: 2,
      maximumAgeTicks: 4,
      range: { perAxis: 10, space: 'stage', originOffset: { x: 0, y: 0 } },
    });
    const target = world.entities.find(entity => entity.kind === 'npc-ship')!;
    const distant = parseWorldState({
      ...world,
      selectedTargetEntityId: target.id,
      entities: world.entities.map(entity =>
        entity.id === target.id ? { ...entity, location: { ...entity.location, position: { x: 1000, y: 0 } } } : entity
      ),
    });
    const accepted = tick(distant, true);
    expect(accepted.specialEffects).toEqual([]);
    expect(accepted.nextEntitySequence).toBe(distant.nextEntitySequence);
    expect(selectPlayerEntity(accepted).armament).toMatchObject({ shotSequence: 1, resolvedShotSequence: 1 });
    expect(selectPlayerEntity(accepted).condition.energy).toBe(selectPlayerEntity(distant).condition.energy - 2);
  });

  it('captures an emission offset once and witnesses only live roster span changes', () => {
    const { world, gameModule, tick } = setup({ ...pulse, emissionOffset: { x: -3, y: 5 } });
    const emitted = tick(world, true);
    expect(emitted.specialEffects[0]!.origin).toEqual({ x: -3, y: 5 });
    const scanned = tick(emitted),
      field = scanned.specialEffects[0]!;
    if (field.kind !== 'pulse') throw Error('Expected pulse');
    expect(field.scanSegments).toEqual([{ firstAgeTick: 1, slotCount: scanned.specialActorSlots.length }]);
    const template = scanned.entities.find(entity => entity.kind === 'npc-ship')!;
    const addedId = `entity-${scanned.nextEntitySequence}`;
    const withActor = parseWorldState({
      ...scanned,
      nextEntitySequence: scanned.nextEntitySequence + 1,
      specialActorSlots: [...scanned.specialActorSlots, addedId],
      entities: [...scanned.entities, { ...template, id: addedId }],
    });
    const grown = tick(withActor),
      continued = tick(grown);
    const grownField = continued.specialEffects[0]!;
    if (grownField.kind !== 'pulse') throw Error('Expected pulse');
    expect(grownField.scanSegments).toEqual([
      { firstAgeTick: 1, slotCount: scanned.specialActorSlots.length },
      { firstAgeTick: 2, slotCount: grown.specialActorSlots.length },
    ]);
    expect(() => validateSavedSpecialEffects(continued, gameModule)).not.toThrow();
    expect(() =>
      validateSavedSpecialEffects(
        parseWorldState({ ...continued, specialEffects: [{ ...grownField, cursor: 2 }] }),
        gameModule
      )
    ).toThrow('cursor');
  });
});
