/** Actual BM1 policies through engine owners, including persistent continuation. */
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { createSaveSnapshot, parseSaveSnapshot } from '@engine/persistence/save-snapshot';
import { nextRandomInteger } from '@engine/random/seeded-random';
import { boardSelectedShip } from '@engine/simulation/features/boarding';
import { initializeFleetPresence } from '@engine/simulation/features/fleet';
import { transport } from '@engine/simulation/features/transport';
import { parseWorldState, selectPlayerEntity, type WorldState } from '@engine/simulation/model/world-state';
import data from '../public/game/module.json';
import { rules } from '../rules';
import { createCommunicationController } from '../features/communication/ui/communication-controller';
import { boardingMessages as text } from '../features/boarding/boarding-rules';

const game = createGameModule(data, rules);
function setup(seed: number, fullSlots = false) {
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  const initial = store.getState().world!;
  const player = selectPlayerEntity(initial);
  const target = initial.entities.find(actor => actor.kind === 'npc-ship' && actor.definitionId === 7)!;
  if (target.kind !== 'npc-ship') throw Error('Missing BM1 Runabout fixture');
  const world = parseWorldState({
    ...initial,
    selectedTargetEntityId: target.id,
    progression: {
      ...initial.progression!,
      experience: { ...initial.progression!.experience, 'away-team': 100, engineering: 100 },
    },
    entities: initial.entities.map(actor => {
      if (actor.id === target.id)
        return {
          ...target,
          governmentId: 12,
          generation: null,
          randomState: seed,
          condition: { hull: 1, shields: 0 },
          combat: { ...target.combat, blameDeath: false },
          navigation: { ...target.navigation, targetEntityId: null },
          location: { ...target.location, position: player.location.position },
        };
      if (actor.id === player.id && fullSlots)
        return { ...player, equipment: { ...player.equipment!, ownedWeaponIds: Array(9).fill(1) } };
      return actor;
    }),
  });
  return { world, targetId: target.id };
}
const notice = (world: WorldState) => selectPlayerEntity(world).feedback.notice;
const reload = (world: WorldState) =>
  parseSaveSnapshot(JSON.parse(JSON.stringify(createSaveSnapshot(world, 'earth-officer', game))), game).world;

describe('BM1 boarding integration', () => {
  it('pillages exactly once, settles one death and retains rewards/standing/Pirate on reload', () => {
    // NPC seed2: penalty1, money229, outcome1; target size1 =>249 latinum.
    const { world, targetId } = setup(2);
    const next = boardSelectedShip(world, game);
    expect(selectPlayerEntity(next).inventory.resources.latinum).toBe(
      selectPlayerEntity(world).inventory.resources.latinum! + 249
    );
    expect(notice(next)?.message).toBe(text.pillage(249));
    expect(next.progression!.tallies.pirate).toBe(world.progression!.tallies.pirate! + 1);
    expect(next.progression!.randomState).toBe(world.progression!.randomState);
    expect(next.entities.some(actor => actor.id === targetId)).toBe(false);
    expect(next.actorDeathEvents.filter(event => event.actorEntityId === targetId)).toHaveLength(1);
    expect(next.lifecycle.systemStanding.find(row => row.systemId === 1)!.value).toBe(
      world.lifecycle.systemStanding.find(row => row.systemId === 1)!.value - 1
    );
    // Ordinary hit settlement draws once before its target-player conjunct;
    // boarding itself consumes only the boarded stream.
    expect(next.randomState).toBe(nextRandomInteger(world.randomState, 5).state);
    expect(boardSelectedShip(next, game)).toBe(next);
    const restored = reload(next);
    expect(selectPlayerEntity(restored).inventory).toEqual(selectPlayerEntity(next).inventory);
    expect(restored.progression).toEqual(next.progression);
    expect(restored.lifecycle.systemStanding).toEqual(next.lifecycle.systemStanding);
    expect(boardSelectedShip(restored, game)).toBe(restored);
  });
  it.each([false, true])(
    'installs salvage in the first empty slot or loses it when full (full=%s), surviving reload',
    full => {
      // NPC seed9: penalty1, money47, outcome5, column0, chance1 =>Type X.
      const { world } = setup(9, full);
      const next = boardSelectedShip(world, game);
      const before = selectPlayerEntity(world).equipment!.ownedWeaponIds;
      const after = selectPlayerEntity(next).equipment!.ownedWeaponIds;
      expect(notice(next)?.message).toBe(text.salvage('Type X Phaser'));
      if (full) expect(after).toEqual(before);
      if (!full) expect(after).toEqual(before.map((id, index) => (index === before.indexOf(null) ? 1 : id)));
      expect(selectPlayerEntity(reload(next)).equipment).toEqual(selectPlayerEntity(next).equipment);
      expect(next.actorDeathEvents).toHaveLength(1);
    }
  );
  it('captures the existing damaged actor, preserves identity/condition on reload and reconstructs full on revisit', () => {
    // NPC seed1: penalty1, money184, outcome3, absent second column: capture.
    const { world, targetId } = setup(1);
    const next = boardSelectedShip(world, game);
    const before = world.entities.find(actor => actor.id === targetId)!;
    expect(next.fleet!.ships).toHaveLength(1);
    // Captured in this visit: it keeps its ordinary minimap blip until re-created.
    expect(next.fleet!.deployments).toEqual([
      { ownedShipId: 'owned-1', entityId: targetId, orderId: null, captured: true },
    ]);
    expect(next.entities.find(actor => actor.id === targetId)).toMatchObject({
      governmentId: 16,
      condition: { hull: 1, shields: 0 },
      location: before.location,
    });
    expect(next.actorDeathEvents).toHaveLength(0);
    expect(notice(next)?.message).toBe(text.capture);
    expect(next.fleet!.ships[0]).toMatchObject({ id: 'owned-1', definitionId: 7, systemId: 1 });
    const restored = reload(next);
    expect(restored.fleet).toEqual(next.fleet);
    expect(restored.entities.find(actor => actor.id === targetId)).toEqual(
      next.entities.find(actor => actor.id === targetId)
    );
    // Re-entry rebuilds the captured ship from its fleet record. This check uses
    // ordinary re-entry without issuing any fleet travel order.
    const departed = parseWorldState({
      ...restored,
      selectedTargetEntityId: null,
      fleet: { ...restored.fleet!, deployments: [] },
      specialActorSlots: restored.specialActorSlots.map(id => (id === targetId ? null : id)),
      entities: restored.entities.filter(actor => actor.id !== targetId),
    });
    const revisited = initializeFleetPresence(departed, game);
    const id = revisited.fleet!.deployments[0]!.entityId;
    expect(revisited.entities.find(actor => actor.id === id)).toMatchObject({
      governmentId: 16,
      condition: { hull: 50, shields: 50 },
    });
    expect(revisited.fleet!.ships).toEqual(next.fleet!.ships);
    expect(initializeFleetPresence(revisited, game)).toBe(revisited);
  });
  it('acknowledges another capture of an owned actor without duplicate identity, then removes that identity on pillage', () => {
    const { world, targetId } = setup(1);
    const captured = boardSelectedShip(world, game);
    const reseed = (value: WorldState, seed: number) =>
      parseWorldState({
        ...value,
        entities: value.entities.map(actor => (actor.id === targetId ? { ...actor, randomState: seed } : actor)),
      });
    // Government16 is neutral here: seed3 => money118, outcome3, absent column1.
    const repeated = boardSelectedShip(reseed(captured, 3), game);
    expect(repeated.fleet).toEqual(captured.fleet);
    expect(notice(repeated)?.message).toBe(text.capture);
    const pillaged = boardSelectedShip(reseed(repeated, 1), game);
    expect(pillaged.fleet!.ships).toHaveLength(0);
    expect(pillaged.fleet!.deployments).toHaveLength(0);
    expect(pillaged.actorDeathEvents).toHaveLength(1);
  });
  it('fails capture by experience and applies no resource reward', () => {
    const { world } = setup(1);
    const untrained = parseWorldState({
      ...world,
      progression: { ...world.progression!, experience: { ...world.progression!.experience, engineering: 99 } },
    });
    const next = boardSelectedShip(untrained, game);
    expect(notice(next)?.message).toBe(text.experience);
    expect(next.actorDeathEvents).toHaveLength(1);
    expect(selectPlayerEntity(next).inventory.resources).toEqual(selectPlayerEntity(untrained).inventory.resources);
    expect(next.progression!.tallies.pirate).toBe(untrained.progression!.tallies.pirate! + 1);
  });
  it.each([false, true])('retains saved blame through the single opposing-ship death owner (blame=%s)', blameDeath => {
    const { world, targetId } = setup(2);
    const input = parseWorldState({
      ...world,
      entities: world.entities.map(actor =>
        actor.id === targetId && actor.kind === 'npc-ship'
          ? { ...actor, governmentId: 2, combat: { ...actor.combat, blameDeath } }
          : actor
      ),
    });
    const next = boardSelectedShip(input, game);
    expect(next.actorDeathEvents).toHaveLength(1);
    expect(next.progression!.tallies.mercenary).toBe(world.progression!.tallies.mercenary! + (blameDeath ? 1 : 0));
    const hit = nextRandomInteger(world.randomState, 5);
    const reward = nextRandomInteger(hit.state, 5);
    expect(next.randomState).toBe(blameDeath ? reward.state : hit.state);
    // Boarding's own opponent reward is1. The death owner adds size×reward.
    expect(next.lifecycle.systemStanding.find(row => row.systemId === 1)!.value).toBe(
      world.lifecycle.systemStanding.find(row => row.systemId === 1)!.value + 1 + (blameDeath ? reward.value : 0)
    );
    expect(boardSelectedShip(next, game)).toBe(next);
  });
  it('rejects no selection, stations and non-overlap without draws or rewards', () => {
    const { world, targetId } = setup(1);
    const station = world.entities.find(actor => actor.kind === 'station')!;
    [
      parseWorldState({ ...world, selectedTargetEntityId: null }),
      parseWorldState({ ...world, selectedTargetEntityId: station.id }),
      parseWorldState({
        ...world,
        entities: world.entities.map(actor =>
          actor.id === targetId ? { ...actor, location: { ...actor.location, position: { x: 1e5, y: 1e5 } } } : actor
        ),
      }),
    ].forEach(input => expect(boardSelectedShip(input, game)).toBe(input));
  });
  it('shows beam notice for a nearby healthy ship without boarding draws or tally', () => {
    const { world, targetId } = setup(1);
    const healthy = parseWorldState({
      ...world,
      entities: world.entities.map(actor =>
        actor.id === targetId ? { ...actor, condition: { hull: 5, shields: 0 } } : actor
      ),
    });
    const next = boardSelectedShip(healthy, game);
    expect(notice(next)).toMatchObject({ code: 'ship-boarded', message: text.beam });
    expect(next.progression).toEqual(world.progression);
    expect(next.entities.find(actor => actor.id === targetId)).toEqual(
      healthy.entities.find(actor => actor.id === targetId)
    );
  });
  it('runs surface then boarding in one Transport with boarding text last', () => {
    const { world, targetId } = setup(2);
    const planet = world.entities.find(actor => actor.kind === 'planet')!;
    const nearby = parseWorldState({
      ...world,
      entities: world.entities.map(actor =>
        actor.id === world.playerEntityId || actor.id === targetId
          ? { ...actor, location: { ...actor.location, position: planet.location.position } }
          : actor
      ),
    });
    const next = transport(nearby, game);
    expect(next.missions!.surfaceMissionIndex).toBe(0);
    expect(notice(next)?.message).toBe(text.pillage(249));
    // Surface, then the boarding outcome; the death notice follows six ticks
    // later, after the explosion frames (sprite 868 frame 13).
    expect(notice(next)!.sequence).toBe((notice(nearby)?.sequence ?? 0) + 2);
    expect(next.scheduledNotices.map(entry => entry.notice.code)).toContain('actor-destroyed');
  });
  it('displays new boarding text through the type13 controller and seeds saved history', () => {
    const report = { sequence: 7, code: 'ship-boarded', message: text.capture };
    const controller = createCommunicationController(null);
    controller.showScan(report.message);
    expect(controller.getSnapshot().report?.message).toBe(text.capture);
    expect(createCommunicationController(report).getSnapshot().report).toBeNull();
  });
});
