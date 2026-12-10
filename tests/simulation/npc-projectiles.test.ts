/** Independent projectile contract tests. Full ticks exercise emission ordering,
 * delayed impact, atomic publication and saved continuation together. */
import { describe, expect, it, vi } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules as demoRules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { createActorOpacity } from '../../src/rendering/shared/actor-opacity';
import { IDLE_PLAYER_CONTROLS as idle } from '../../src/simulation/commands/player-controls';
import type { GameRules } from '../../src/simulation/contracts/game-rules';
import type { NpcDecision, NpcDecisionContext } from '../../src/simulation/contracts/npc-decision-rules';
import { projectileOverlapsTarget } from '../../src/simulation/features/projectile-collision';
import {
  actorCombat,
  actorNavigation,
  isDecisionActor,
  withActorDecisionState,
} from '../../src/simulation/model/decision-actor';
import { createNpcCombatState } from '../../src/simulation/model/npc-state';
import {
  parseWorldState,
  selectPlayerEntity,
  selectWorldTarget,
  WorldStateSchema,
  type WorldState,
} from '../../src/simulation/model/world-state';
import { selectSelectedContactView } from '../../src/ui/contact-view';

const unchanged = ({ self }: NpcDecisionContext): NpcDecision => ({
  combat: self.combat,
  targetEntityId: self.targetEntityId,
  targetOffset: self.targetOffset,
  randomState: self.randomState,
  actorWrites: [],
  beamShots: [],
  projectileShots: [],
  departure: null,
  notice: null,
});
const ships = (world: WorldState) => world.entities.filter(actor => actor.kind === 'npc-ship');
const station = (world: WorldState) => world.entities.find(actor => actor.kind === 'station')!;
const shot = (targetEntityId: string) => ({
  weaponDefinitionId: 102,
  targetEntityId,
  rotationDegrees: 0,
  launchSpeedPerFrame: 3,
});

function setup(policy?: GameRules['decideNpcCombat'], overrides: Partial<GameRules> = {}, structureScale = 1) {
  const game = createGameModule(
    {
      ...demo,
      content: {
        ...demo.content,
        entityDefinitions: demo.content.entityDefinitions.map(entity =>
          entity.category === 'structure' ? { ...entity, constructionScale: structureScale } : entity
        ),
      },
      starts: demo.starts.map(start => ({ ...start, player: { ...start.player, position: { x: 0, y: 0 } } })),
      systems: demo.systems.map(system => ({
        ...system,
        planet: { ...system.planet, placement: { ...system.planet.placement, position: { x: 0, y: 0 } } },
        stations: system.stations.map(station => ({ ...station, positionOffset: { x: 0, y: 0 } })),
      })),
    },
    {
      ...demoRules,
      createVisitEncounter: context => ({
        randomState: context.randomState,
        ships: [1, 2].map(governmentId => ({
          definitionId: 4,
          governmentId,
          name: `Marker ${governmentId}`,
          position: context.playerPosition,
          initialTarget: { kind: 'planet' as const },
        })),
      }),
      decideNpcCombat: policy,
      updateNpcMovement: (movement, _vessel, _target, _zoom, randomState) => ({ movement, randomState }),
      // An independent shield-overflow policy lets assertions distinguish original
      // emitter size and player shield overflow without importing a concrete game.
      resolvePrimaryHit: ({ attacker, weapon, target }) => {
        const damage = attacker.sizeClass * weapon.baseDamage;
        return {
          shields: Math.max(0, target.condition.shields - damage),
          hull: Math.max(0, target.condition.hull - Math.max(0, damage - target.condition.shields)),
        };
      },
      ...overrides,
    }
  );
  const store = createAppStore(game);
  store.getState().startGame('lifecycle-survey');
  const tick = () => {
    store.getState().advanceWorld(idle);
    return store.getState().world!;
  };
  return { game, store, tick };
}

function once(target: (context: NpcDecisionContext) => string, departure = false): GameRules['decideNpcCombat'] {
  return context => {
    if (
      context.self.kind === 'station' ||
      context.self.governmentId !== 1 ||
      context.self.combat.primaryWeaponTimer !== null
    )
      return null;
    return {
      ...unchanged(context),
      combat: { ...context.self.combat, primaryWeaponTimer: 'inert' },
      projectileShots: [shot(target(context))],
      departure: departure ? { code: 'departed', message: 'The marker courier departs.', durationTicks: 0 } : null,
    };
  };
}

describe('shared decision actors', () => {
  it('decides stations and ships in slot order, exposes scalar percentage and applies writes before the next actor', () => {
    const seen: string[] = [];
    const { store, tick } = setup(context => {
      seen.push(context.self.id);
      if (context.self.kind === 'station') {
        expect(context.self.strengthPercent).toBe(100);
        return {
          ...unchanged(context),
          actorWrites: [
            {
              actorId: context.slots.find(slot => slot?.kind === 'npc-ship')!.id,
              targetEntityId: context.player.id,
              alert: 'combat',
            },
          ],
        };
      }
      if (context.self.governmentId === 1) expect(context.self.combat.alert).toBe('combat');
      return {
        ...unchanged(context),
        actorWrites: [
          {
            actorId: context.slots.find(slot => slot?.kind === 'station')!.id,
            targetEntityId: context.self.id,
            alert: 'combat',
          },
        ],
      };
    });
    const before = store.getState().world!;
    const next = tick();
    expect(seen).toEqual(before.specialActorSlots.filter(id => id !== null));
    expect(station(next).combat!.navigation.targetEntityId).toBe(ships(next)[1]!.id);
    expect(station(next).combat!.state.alert).toBe('combat');
    expect(station(next).location).toEqual(station(before).location);
  });

  it('provokes a station once at player emission, using its shared state', () => {
    const response = vi.fn(demoRules.respondToPlayerShot!);
    const { store } = setup(undefined, { respondToPlayerShot: response });
    const id = station(store.getState().world!).id;
    store.getState().selectTarget(id);
    Array.from({ length: 6 }).forEach(() => store.getState().advanceWorld(idle));
    store.getState().advanceWorld({ ...idle, firePrimary: true });
    expect(response).toHaveBeenCalledOnce();
    expect(station(store.getState().world!).combat!.navigation.targetEntityId).toBe(
      store.getState().world!.playerEntityId
    );
    expect(station(store.getState().world!).combat!.state.alert).toBe('combat');
  });

  it.each([
    { opacity: 24 },
    { opacity: 105 },
    { opacity: -5 },
    { opacity: 2.5 },
    { fallbackPrimaryWeaponId: 99999 },
    { blameDeath: true },
  ])('rejects invalid decision combat atomically: %j', invalid => {
    const { store, tick } = setup(context => ({
      ...unchanged(context),
      combat: { ...context.self.combat, ...invalid },
    }));
    const before = store.getState().world;
    expect(tick).toThrow();
    expect(store.getState().world).toBe(before);
  });

  it('saves station combat and stream, rejects missing state and invalid opacity without replacing the world', () => {
    const { store, tick } = setup(context =>
      context.self.kind === 'station'
        ? {
            ...unchanged(context),
            combat: { ...context.self.combat, cloaked: true, opacity: 25, fallbackPrimaryWeaponId: 102 },
            targetEntityId: context.player.id,
            randomState: 4321,
          }
        : null
    );
    tick();
    const saved = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(saved)));
    expect(station(store.getState().world!).combat).toEqual(station(saved.world).combat);
    [undefined, { ...station(saved.world).combat!.state, opacity: 17 }].forEach(state => {
      const before = store.getState().world;
      expect(() =>
        store.getState().restoreSaveSnapshot({
          ...saved,
          world: {
            ...saved.world,
            entities: saved.world.entities.map(actor =>
              actor.kind === 'station' ? { ...actor, combat: { ...actor.combat, state } } : actor
            ),
          },
        })
      ).toThrow();
      expect(store.getState().world).toBe(before);
    });
  });

  it('installs a fallback once and rejects a later replacement', () => {
    const { store, tick } = setup(context => ({
      ...unchanged(context),
      combat: {
        ...context.self.combat,
        fallbackPrimaryWeaponId: context.self.combat.fallbackPrimaryWeaponId === null ? 101 : 102,
      },
    }));
    tick();
    const before = store.getState().world;
    expect(tick).toThrow(/write-once/);
    expect(store.getState().world).toBe(before);
  });
});

describe('NPC projectile owner', () => {
  it('uses player geometry for player collisions and ordinary geometry for the same hull as traffic', () => {
    const { tick, store, game } = setup(once(context => context.player.id));
    const world = tick();
    const player = selectPlayerEntity(world);
    const geometry = {
      ...game.definition.combatGeometry,
      entities: game.definition.combatGeometry.entities.map(item =>
        item.entityDefinitionId === player.definitionId
          ? { ...item, size: { width: 2, height: 2 }, playerSize: { width: 200, height: 200 } }
          : item
      ),
    };
    const projectile = { ...world.projectiles[0]!, position: { x: 80, y: 0 } };
    expect(projectileOverlapsTarget(projectile, player, geometry)).toBe(true);
    expect(
      projectileOverlapsTarget(
        projectile,
        { ...ships(store.getState().world!)[0]!, definitionId: player.definitionId, location: player.location },
        geometry
      )
    ).toBe(false);
  });

  it('never retargets a shot when its target departs before impact', () => {
    const hit = vi.fn(demoRules.resolvePrimaryHit);
    const { tick, store } = setup(
      context => {
        if (context.self.kind === 'station') return null;
        if (context.self.governmentId === 2)
          return {
            ...unchanged(context),
            departure: { code: 'departed', message: 'Traffic leaves.', durationTicks: 0 },
          };
        return once(ctx => ctx.slots.find(slot => slot?.governmentId === 2)!.id)!(context);
      },
      { resolvePrimaryHit: hit },
      3
    );
    const first = tick();
    const missingId = first.projectiles[0]!.targetEntityId;
    expect(first.entities.some(actor => actor.id === missingId)).toBe(false);
    expect(first.projectiles[0]!.targetEntityId).toBe(missingId);
    Array.from({ length: 61 }).forEach(tick);
    expect(hit).not.toHaveBeenCalled();
    expect(store.getState().world!.projectiles).toEqual([]);
    expect(selectPlayerEntity(store.getState().world!).condition.shields).toBe(25);
  });

  it.each([
    { weaponDefinitionId: 99999 },
    { weaponDefinitionId: 101 },
    { targetEntityId: 'entity-99999' },
    { rotationDegrees: Infinity },
    { launchSpeedPerFrame: -1 },
    { power: 7 },
  ])('rejects a whole emission decision before publication: %j', invalid => {
    const { store, tick } = setup(context => ({
      ...unchanged(context),
      projectileShots: [{ ...shot(context.player.id), ...invalid }],
    }));
    const before = store.getState().world;
    expect(tick).toThrow();
    expect(store.getState().world).toBe(before);
  });

  it.each(['player', 'npc', 'station'] as const)('impacts its own %s target once after the existing delay', kind => {
    const { store, tick } = setup(
      once(context =>
        kind === 'player'
          ? context.player.id
          : context.slots.find(slot =>
              kind === 'npc' ? slot?.kind === 'npc-ship' && slot.governmentId === 2 : slot?.kind === 'station'
            )!.id
      )
    );
    const original = store.getState().world!;
    const target =
      kind === 'player' ? selectPlayerEntity(original) : kind === 'npc' ? ships(original)[1]! : station(original);
    const first = tick();
    expect(first.projectiles).toHaveLength(1);
    expect(first.projectiles[0]).toMatchObject({
      position: ships(original)[0]!.location.position,
      ageTicks: 0,
      spawnedTick: 1,
      launchSpeedPerFrame: 3,
      emitterDefinitionId: 4,
    });
    expect(tick().projectiles[0]!.impactAgeTicks).toBe(0);
    expect(tick().projectiles[0]!.impactAgeTicks).toBe(1);
    const impacted = tick().entities.find(actor => actor.id === target.id)!;
    if (impacted.kind === 'station') expect(impacted.combat!.strength).toBe(station(original).combat!.strength - 7);
    if (impacted.kind === 'npc-ship') expect(impacted.condition).toEqual({ hull: 80, shields: 18 });
    if (impacted.kind === 'player-ship') expect(impacted.condition).toMatchObject({ hull: 80, shields: 18 });
    Array.from({ length: 5 }).forEach(tick);
    expect(store.getState().world!.entities.find(actor => actor.id === target.id)).toEqual(impacted);
    expect(store.getState().world!.projectiles).toEqual([]);
  });

  it('captures structure size for player overflow, regardless of ship definitions', () => {
    const hit = vi.fn<GameRules['resolvePrimaryHit']>(({ attacker, weapon, target }) => ({
      hull: Math.max(
        0,
        target.condition.hull - Math.max(0, attacker.sizeClass * weapon.baseDamage - target.condition.shields)
      ),
      shields: Math.max(0, target.condition.shields - attacker.sizeClass * weapon.baseDamage),
    }));
    const { tick, store } = setup(
      context =>
        context.self.kind === 'station' &&
        context.self.id === context.slots.find(slot => slot?.kind === 'station')?.id &&
        context.self.combat.primaryWeaponTimer === null
          ? {
              ...unchanged(context),
              combat: { ...context.self.combat, primaryWeaponTimer: 'inert' },
              projectileShots: [shot(context.player.id)],
            }
          : null,
      { resolvePrimaryHit: hit },
      3
    );
    const saved = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot({
      ...saved,
      world: {
        ...saved.world,
        entities: saved.world.entities.map(actor =>
          actor.kind === 'player-ship' ? { ...actor, condition: { ...actor.condition, shields: 3 } } : actor
        ),
      },
    });
    Array.from({ length: 4 }).forEach(tick);
    expect(hit).toHaveBeenCalledOnce();
    expect(hit.mock.calls[0]![0].attacker.sizeClass).toBe(3);
    expect(selectPlayerEntity(store.getState().world!).condition).toMatchObject({ hull: 62, shields: 0 });
  });

  it('retains a dead emitter, captured attacker identity and exact saved continuation', () => {
    let emitterId = '';
    const observed: unknown[] = [];
    const { store, game, tick } = setup(
      context => {
        if (context.self.kind === 'station') return null;
        if (context.self.governmentId === 1) {
          emitterId = context.self.id;
          return once(ctx => ctx.slots.find(slot => slot?.kind === 'npc-ship' && slot.governmentId === 2)!.id)!(
            context
          );
        }
        if (context.slots.some(slot => slot?.id === emitterId))
          return { ...unchanged(context), beamShots: [{ weaponDefinitionId: 101, targetEntityId: emitterId }] };
        return null;
      },
      {
        resolvePrimaryHit: context =>
          context.weapon.id === 101
            ? { hull: 0, shields: 0 }
            : { hull: context.target.condition.hull, shields: context.target.condition.shields - 7 },
        resolveLifecycleHit: context => {
          observed.push(context.attacker);
          return null;
        },
      }
    );
    tick();
    expect(store.getState().world!.entities.some(actor => actor.id === emitterId)).toBe(false);
    expect(store.getState().world!.projectiles[0]!.emitterEntityId).toBe(emitterId);
    const saved = store.getState().captureSaveSnapshot();
    const restored = createAppStore(game);
    restored.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(saved)));
    Array.from({ length: 3 }).forEach(() => {
      tick();
      restored.getState().advanceWorld(idle);
    });
    expect(restored.getState().world).toEqual(store.getState().world);
    expect(ships(store.getState().world!)[0]!.condition.shields).toBe(18);
    expect(observed).toContainEqual({ kind: 'npc', id: emitterId, sizeClass: 1 });
    const before = restored.getState().world;
    expect(() =>
      restored.getState().restoreSaveSnapshot({
        ...saved,
        world: {
          ...saved.world,
          projectiles: saved.world.projectiles.map(projectile => ({
            ...projectile,
            emitterEntityId: 'entity-999999',
          })),
        },
      })
    ).toThrow();
    expect(restored.getState().world).toBe(before);
  });

  it('homes on a planet through the flight policy and expires without any collision or hit', () => {
    const hit = vi.fn(demoRules.resolvePrimaryHit);
    const motion = vi.fn(demoRules.advanceProjectileMotion!);
    const { store, tick } = setup(
      once(context => context.planetEntityId),
      { resolvePrimaryHit: hit, advanceProjectileMotion: motion }
    );
    Array.from({ length: 62 }).forEach(tick);
    expect(motion).toHaveBeenCalled();
    expect(motion.mock.calls[0]![0].targetPosition).toEqual(
      store.getState().world!.entities.find(actor => actor.kind === 'planet')!.location.position
    );
    expect(hit).not.toHaveBeenCalled();
    expect(store.getState().world!.projectiles).toEqual([]);
  });

  it('stops later projectile work after a terminal player impact', () => {
    const hit = vi.fn(() => ({ hull: 0, shields: 0 }));
    const { tick, store } = setup(
      context =>
        context.self.kind === 'npc-ship' && context.self.combat.primaryWeaponTimer === null
          ? {
              ...unchanged(context),
              combat: { ...context.self.combat, primaryWeaponTimer: 'inert' },
              projectileShots: [shot(context.player.id)],
            }
          : null,
      { resolvePrimaryHit: hit }
    );
    Array.from({ length: 4 }).forEach(tick);
    const world = store.getState().world!;
    expect(world.status).toBe('player-destroyed');
    expect(hit).toHaveBeenCalledOnce();
    expect(world.projectiles.map(projectile => projectile.impactAgeTicks)).toEqual([2, 1]);
  });
});

describe('departure and cloak', () => {
  it('shares station cloak refusal with ships for selection, hail and the clicked-target quirk', () => {
    const { store } = setup();
    const before = store.getState().world!;
    const hidden = station(before);
    const visible = ships(before)[0]!;
    const world = parseWorldState({
      ...before,
      selectedTargetEntityId: hidden.id,
      entities: before.entities.map(actor => {
        if (!isDecisionActor(actor)) return actor;
        if (actor.id === hidden.id)
          return withActorDecisionState(actor, { ...actorCombat(actor), cloaked: true, opacity: 25 });
        if (actor.id === visible.id)
          return withActorDecisionState(actor, actorCombat(actor), {
            ...actorNavigation(actor),
            targetEntityId: hidden.id,
          });
        return actor;
      }),
    });
    expect(selectWorldTarget(world, hidden.id)).toBe(world);
    expect(selectWorldTarget(world, visible.id)).toBe(world);
    expect(selectSelectedContactView({ ...store.getState(), world })).toBeNull();
    expect(createActorOpacity(world).sample(hidden.id, 1)).toBe(0.25);
    // Visible station targeting a cloaked ship has the same source quirk.
    const shipHidden = parseWorldState({
      ...before,
      entities: before.entities.map(actor => {
        if (!isDecisionActor(actor)) return actor;
        if (actor.id === visible.id) return withActorDecisionState(actor, { ...actorCombat(actor), cloaked: true });
        if (actor.id === hidden.id)
          return withActorDecisionState(actor, actorCombat(actor), {
            ...actorNavigation(actor),
            targetEntityId: visible.id,
          });
        return actor;
      }),
    });
    expect(selectWorldTarget(shipHidden, hidden.id)).toBe(shipHidden);
  });
  it('completes emissions/writes then removes a generated actor before movement, without outcomes, and rolls back failed arrival', () => {
    const lifecycle = vi.fn(demoRules.resolveLifecycleHit!);
    const move = vi.fn<GameRules['updateNpcMovement']>((movement, _vessel, _target, _zoom, randomState) => ({
      movement,
      randomState,
    }));
    const { store, tick } = setup(
      context => {
        const result = once(ctx => ctx.player.id, true)!(context);
        if (!result) return null;
        return {
          ...result,
          actorWrites: [
            {
              actorId: context.slots.find(slot => slot?.governmentId === 2)!.id,
              targetEntityId: context.player.id,
              alert: 'combat',
            },
          ],
        };
      },
      { resolveLifecycleHit: lifecycle, updateNpcMovement: move }
    );
    const saved = store.getState().captureSaveSnapshot();
    const emitter = ships(saved.world)[0]!;
    store.getState().restoreSaveSnapshot({
      ...saved,
      world: {
        ...saved.world,
        selectedTargetEntityId: emitter.id,
        entities: saved.world.entities.map(actor => {
          if (actor.id !== emitter.id)
            return isDecisionActor(actor)
              ? withActorDecisionState(actor, actorCombat(actor), {
                  ...actorNavigation(actor),
                  targetEntityId: emitter.id,
                })
              : actor;
          return {
            ...emitter,
            definitionId: 1,
            encounter: null,
            tradeOffer: null,
            tradeSeed: null,
            tradeDemand: null,
            generation: { policyId: 'survey-retirement', governmentId: 1, raceId: 1, name: 'Archive Moth' },
          };
        }),
      },
    });
    const before = store.getState().world!;
    const next = tick();
    expect(next.entities.some(actor => actor.id === emitter.id)).toBe(false);
    expect(next.specialActorSlots).toEqual(before.specialActorSlots.map(id => (id === emitter.id ? null : id)));
    expect(next.lifecycle).toEqual(before.lifecycle);
    expect(next.selectedTargetEntityId).toBeNull();
    expect(station(next).combat!.navigation.targetEntityId).toBeNull();
    expect(ships(next)[0]!.navigation.targetEntityId).toBe(next.playerEntityId);
    expect(ships(next)[0]!.combat.alert).toBe('combat');
    expect(next.projectiles[0]!.emitterEntityId).toBe(emitter.id);
    expect(selectPlayerEntity(next).feedback.notice?.code).toBe('departed');
    expect(next.actorDeathEvents).toEqual([]);
    expect(lifecycle).not.toHaveBeenCalled();
    expect(move).toHaveBeenCalledTimes(1);
    store.getState().captureSaveSnapshot();
    store.getState().selectDestination({ destinationSystemId: 1 });
    const departure = store.getState().world!;
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(arrival.projectiles).toEqual([]);
    expect(arrival.actorDeathEvents).toEqual([]);
    store.getState().rollbackFailedTravel(arrival);
    expect(store.getState().world).toBe(departure);
    expect(store.getState().world!.projectiles).toEqual(next.projectiles);
  });

  it('refuses a cloaked NPC, the clicked-target quirk and hail; renders saved opacity', () => {
    const { store } = setup();
    const before = store.getState().world!;
    const [visible, hidden] = ships(before);
    const world = parseWorldState({
      ...before,
      selectedTargetEntityId: hidden!.id,
      entities: before.entities.map(actor => {
        if (!isDecisionActor(actor)) return actor;
        if (actor.id === hidden!.id)
          return withActorDecisionState(actor, { ...actorCombat(actor), cloaked: true, opacity: 25 });
        if (actor.id === visible!.id)
          return withActorDecisionState(actor, actorCombat(actor), {
            ...actorNavigation(actor),
            targetEntityId: hidden!.id,
          });
        return actor;
      }),
    });
    expect(selectWorldTarget(world, visible!.id)).toBe(world);
    expect(selectWorldTarget(world, hidden!.id)).toBe(world);
    expect(selectSelectedContactView({ ...store.getState(), world })).toBeNull();
    expect(createActorOpacity(world).sample(hidden!.id, 1)).toBe(0.25);
    expect(
      WorldStateSchema.safeParse({
        ...world,
        entities: world.entities.map(actor =>
          actor.id === hidden!.id && actor.kind === 'npc-ship'
            ? { ...actor, combat: { ...actor.combat, opacity: 26 } }
            : actor
        ),
      }).success
    ).toBe(false);
    expect(createNpcCombatState().opacity).toBe(100);
  });
});
