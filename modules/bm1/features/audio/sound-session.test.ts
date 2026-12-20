import { expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import type { AsteroidState } from '@engine/features/asteroids/asteroids-state';
import { SpecialEffectStateSchema } from '@engine/simulation/model/special-effect-state';
import { selectPlayerEntity, type WorldState } from '@engine/simulation/model/world-state';
import type { SoundPlayer } from '@engine/ui/sound-player';
import type { WorldPublication, WorldPublicationSource } from '@engine/ui/world-publication-source';
import pack from '../../public/game/module.json';
import spatial from '../../public/game/spatial.json';
import { rules } from '../../rules';
import { getSpecialWeapon } from '../combat/special-weapon-rules';
import { createSoundSession } from './sound-session';

function fixture() {
  const store = createAppStore(createGameModule(pack, rules));
  store.getState().startGame('klingon-warrior');
  let state: WorldPublication = { world: store.getState().world!, sessionRevision: 1 };
  const listeners = new Set<(publication: WorldPublication) => void>();
  const source: WorldPublicationSource = {
    getSnapshot: () => state,
    subscribe: listener => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const played: string[] = [];
  const stops: string[] = [];
  const player: SoundPlayer = {
    cue: id => ({ play: () => played.push(id), stop: () => stops.push(id) }),
    preload: vi.fn(),
    setMusic: vi.fn(),
    stopAll: vi.fn(),
    soundAwaitsInput: async () => false,
  };
  let enabled = true;
  const session = createSoundSession(source, player, spatial.viewport, () => enabled);
  const publish = (world: WorldState, sessionRevision = state.sessionRevision) => {
    state = { world, sessionRevision };
    listeners.forEach(listener => listener(state));
  };
  const updatePlayer = (
    change: (player: ReturnType<typeof selectPlayerEntity>) => ReturnType<typeof selectPlayerEntity>,
    tick = false
  ) => {
    const world = state.world!;
    publish({
      ...world,
      tick: world.tick + Number(tick),
      entities: world.entities.map(entity => (entity.kind === 'player-ship' ? change(entity) : entity)),
    });
  };
  return {
    source,
    session,
    played,
    stops,
    player,
    publish,
    updatePlayer,
    world: () => state.world!,
    setEnabled: (value: boolean) => {
      enabled = value;
    },
  };
}

it('plays beam once per harvest, with refusals, latched clicks and restored harvests silent', () => {
  const f = fixture();
  const asteroid: AsteroidState = {
    id: 'rock',
    position: { x: 0, y: 0 },
    artType: 1,
    scalePercent: 50,
    spinDegreesPerTick: 2,
    ageTicks: 1,
    phase: 'drifting',
    harvestFrame: null,
    stagePosition: null,
  };
  const publish = (objects: readonly AsteroidState[], sessionRevision = 1) =>
    f.publish(
      {
        ...f.world(),
        asteroids: { visitId: 'v', enteredTick: 0, nextSerial: 2, objects },
      },
      sessionRevision
    );
  publish([asteroid]);
  publish([asteroid]);
  publish([{ ...asteroid, phase: 'latched' }]);
  publish([{ ...asteroid, phase: 'latched' }]);
  expect(f.played).toEqual([]);
  publish([{ ...asteroid, phase: 'harvesting', harvestFrame: 3 }]);
  publish([{ ...asteroid, phase: 'harvesting', harvestFrame: 9 }]);
  publish([]);
  expect(f.played).toEqual(['beam']);
  publish([{ ...asteroid, phase: 'harvesting', harvestFrame: 6 }], 2);
  publish([{ ...asteroid, phase: 'harvesting', harvestFrame: 7 }], 2);
  expect(f.played).toEqual(['beam']);
  f.session.dispose();
});

it('consumes every repair start, ignores repeated publications/completion and stops only owned cues', () => {
  const f = fixture();
  f.updatePlayer(player => ({ ...player, condition: { ...player.condition, repairing: true } }));
  f.publish(f.world());
  f.updatePlayer(player => ({ ...player, condition: { ...player.condition, repairing: false } }));
  f.updatePlayer(player => ({ ...player, condition: { ...player.condition, repairing: true } }));
  expect(f.played).toEqual(['launch', 'launch']);
  f.session.dispose();
  f.session.dispose();
  expect(f.stops).toEqual(['launch']);
  expect(f.player.stopAll).not.toHaveBeenCalled();
  f.session.play('comp1');
  expect(f.played).toHaveLength(2);
});

it('seeds restore/remount and advances disabled baselines without delayed replay', () => {
  const f = fixture();
  f.publish(
    {
      ...f.world(),
      actorDeathEvents: [
        {
          actorEntityId: 'entity-90',
          kind: 'npc-ship',
          definitionId: 1,
          position: { x: 0, y: 0 },
          rotationDegrees: 0,
          tick: f.world().tick,
        },
      ],
    },
    2
  );
  f.publish({ ...f.world() });
  expect(f.played).toEqual([]);
  f.setEnabled(false);
  f.updatePlayer(player => ({ ...player, condition: { ...player.condition, repairing: true } }));
  f.setEnabled(true);
  f.publish({ ...f.world() });
  expect(f.played).toEqual([]);
  f.session.dispose();
  const remounted = createSoundSession(f.source, f.player, spatial.viewport);
  f.publish({ ...f.world() });
  expect(f.played).toEqual([]);
  remounted.dispose();
});

it('plays each simultaneous/same-tick death once without a viewport gate', () => {
  const f = fixture();
  const event = (id: number) => ({
    actorEntityId: `entity-${id}`,
    kind: 'npc-ship' as const,
    definitionId: 1,
    position: { x: 100000, y: 100000 },
    rotationDegrees: 0,
    tick: f.world().tick,
  });
  f.publish({ ...f.world(), actorDeathEvents: [event(90), event(91)] });
  f.publish({ ...f.world() });
  f.publish({ ...f.world(), actorDeathEvents: [...f.world().actorDeathEvents, event(92)] });
  expect(f.played).toEqual(['explode', 'explode', 'explode']);
});

it('observes power failure sequences rather than zero energy or forced decloak', () => {
  const f = fixture();
  f.updatePlayer(player => ({ ...player, condition: { ...player.condition, energy: 0 } }));
  expect(f.played).toEqual([]);
  [1, 2].forEach(sequence =>
    f.updatePlayer(player => ({
      ...player,
      feedback: { ...player.feedback, notice: { sequence, code: 'power-failure', message: 'Failure' } },
    }))
  );
  f.publish({ ...f.world() });
  expect(f.played).toEqual(['powerfail', 'powerfail']);
});

it('handles cloak on/off and pulses from accepted channel history without effect or opacity heuristics', () => {
  const f = fixture();
  f.updatePlayer(player => ({
    ...player,
    armament: {
      ...player.armament,
      weaponDefinitionId: 22,
      shotSequence: 0,
      resolvedShotSequence: 0,
      lastAcceptedShot: null,
    },
  }));
  [1, 2].forEach(sequence =>
    f.updatePlayer(
      player => ({
        ...player,
        armament: {
          ...player.armament,
          shotSequence: sequence,
          resolvedShotSequence: sequence,
          lastAcceptedShot: { sequence, weaponDefinitionId: 22, targetEntityId: null, tick: f.world().tick + 1 },
        },
      }),
      true
    )
  );
  expect(f.played).toEqual(['cloak', 'cloak']);
  f.updatePlayer(player => ({ ...player, specialStatus: { ...player.specialStatus, cloaked: false } }));
  expect(f.played).toHaveLength(2);
});

it('stays silent when a rolled-back replacement republishes an older shot in the same tick', () => {
  const f = fixture();
  const reset = { shotSequence: 0, resolvedShotSequence: 0, lastAcceptedShot: null };
  f.updatePlayer(player => ({ ...player, armament: { ...player.armament, weaponDefinitionId: 22, ...reset } }));
  f.updatePlayer(
    player => ({
      ...player,
      armament: {
        ...player.armament,
        shotSequence: 1,
        resolvedShotSequence: 1,
        lastAcceptedShot: { sequence: 1, weaponDefinitionId: 22, targetEntityId: null, tick: f.world().tick + 1 },
      },
    }),
    true
  );
  const fired = f.world();
  expect(f.played).toEqual(['cloak']);
  // The replacement resets the channel; the rollback restores the fired world.
  f.updatePlayer(player => ({ ...player, armament: { ...player.armament, ...reset } }));
  f.publish(fired);
  expect(f.played).toEqual(['cloak']);
});

it('observes new projectile IDs for every emitter once and uses the fedpulse binding quirk', () => {
  const f = fixture();
  const current = selectPlayerEntity(f.world());
  const shot = (id: number, x: number) => ({
    id: `entity-${id}`,
    emitterEntityId: current.id,
    emitterDefinitionId: current.definitionId,
    weaponDefinitionId: 10,
    targetEntityId: null,
    systemId: current.location.systemId,
    position: { x, y: current.location.position.y },
    rotationDegrees: 0,
    launchSpeedPerFrame: 0,
    spawnedTick: f.world().tick,
    ageTicks: 0,
    impactAgeTicks: null,
  });
  f.publish({
    ...f.world(),
    projectiles: [shot(90, current.location.position.x), shot(91, current.location.position.x)],
  });
  f.publish({ ...f.world() });
  f.publish({ ...f.world(), projectiles: [...f.world().projectiles, shot(92, current.location.position.x + 100000)] });
  expect(f.played).toEqual(['rompulse', 'rompulse']);
});

it('ignores silent/unavailable assets but permits repeated accepted UI calls', () => {
  const f = fixture();
  ['comm1', 'clip-comp1', 'alert', 'music2', 'musicintro', 'menumusic', 'torp2', 'fedpulse'].forEach(id =>
    f.session.play(id as Parameters<typeof f.session.play>[0])
  );
  f.session.play('comp1');
  f.session.play('comp1');
  expect(f.played).toEqual(['comp1', 'comp1']);
});

it('matches a tractor clip to its accepted target instead of another channel target', () => {
  const f = fixture();
  f.updatePlayer(player => ({
    ...player,
    armament: {
      ...player.armament,
      weaponDefinitionId: 25,
      shotSequence: 0,
      resolvedShotSequence: 0,
      lastAcceptedShot: null,
    },
  }));
  const player = selectPlayerEntity(f.world());
  const targets = f.world().entities.filter(entity => entity.kind !== 'player-ship');
  const policy = getSpecialWeapon(25);
  if (policy?.kind !== 'tractor') throw Error('Missing tractor policy');
  const publish = (sequence: number, targetEntityId: string) => {
    const world = f.world();
    const tick = world.tick + 1;
    f.publish({
      ...world,
      tick,
      entities: world.entities.map(entity =>
        entity.kind === 'player-ship'
          ? {
              ...entity,
              armament: {
                ...entity.armament,
                shotSequence: sequence,
                resolvedShotSequence: sequence,
                lastAcceptedShot: { sequence, weaponDefinitionId: 25, targetEntityId, tick },
              },
            }
          : entity
      ),
      specialEffects: [
        SpecialEffectStateSchema.parse({
          id: `entity-${900 + sequence}`,
          kind: 'tractor',
          emitterEntityId: player.id,
          emitterDefinitionId: player.definitionId,
          weaponDefinitionId: 25,
          systemId: player.location.systemId,
          origin: player.location.position,
          spawnedTick: tick,
          ageTicks: 0,
          effectDefinitionId: 'tractor',
          targetEntityId: targets[0]!.id,
          policy,
        }),
      ],
    });
  };
  publish(1, targets[1]!.id);
  expect(f.played).toEqual([]);
  publish(2, targets[0]!.id);
  expect(f.played).toEqual(['tractorbeam']);
});

it('distinguishes NPC hail and audible departure from silent management departure', () => {
  const f = fixture();
  const player = selectPlayerEntity(f.world());
  const actor = f.world().entities.find(actor => actor.kind === 'npc-ship');
  expect(actor?.kind).toBe('npc-ship');
  if (actor?.kind !== 'npc-ship') throw Error('Missing fixture actor');
  const publishActor = (next: typeof actor) =>
    f.publish({ ...f.world(), entities: f.world().entities.map(entity => (entity.id === actor.id ? next : entity)) });
  publishActor({
    ...actor,
    location: { ...actor.location, position: player.location.position },
    combat: { ...actor.combat, hail: 'delivered' },
    departure: { elapsedTicks: 0, durationTicks: 6, notice: null },
  });
  expect(f.played).toEqual(['comm']);
  publishActor({ ...actor, location: { ...actor.location, position: player.location.position } });
  publishActor({
    ...actor,
    location: { ...actor.location, position: player.location.position },
    departure: { elapsedTicks: 0, durationTicks: 6, notice: { code: 'departed', message: 'Departing' } },
  });
  f.publish({ ...f.world() });
  expect(f.played).toEqual(['comm', 'enterwarp']);
});

it('plays every NPC beam in consecutive publications, without repeating a same-tick list', () => {
  const f = fixture();
  const player = selectPlayerEntity(f.world());
  const event = (tick: number) => ({
    tick,
    emitterEntityId: 'entity-90',
    weaponDefinitionId: 1,
    targetEntityId: player.id,
    origin: player.location.position,
    targetPosition: player.location.position,
  });
  [1, 2].forEach(tick =>
    f.publish({ ...f.world(), tick, npcBeamEvents: [event(tick), { ...event(tick), emitterEntityId: 'entity-91' }] })
  );
  f.publish({ ...f.world() });
  expect(f.played).toEqual(['beamphaser', 'beamphaser', 'beamphaser', 'beamphaser']);
});

it('leaves provisional purchases and captures silent until their lifecycle confirms completion', () => {
  const f = fixture();
  const player = selectPlayerEntity(f.world());
  const fleet = f.world().fleet!;
  const owned = { id: 'owned-90', definitionId: 1, name: 'New ship', raceId: null, systemId: player.location.systemId };
  f.publish({
    ...f.world(),
    fleet: {
      ...fleet,
      nextOwnedShipSequence: 91,
      ships: [...fleet.ships, owned],
      deployments: [...fleet.deployments, { ownedShipId: owned.id, entityId: 'entity-90' }],
    },
  });
  f.publish({ ...f.world() });
  f.publish({
    ...f.world(),
    fleet: {
      ...f.world().fleet!,
      nextOwnedShipSequence: 92,
      ships: [...f.world().fleet!.ships, { ...owned, id: 'owned-91' }],
      deployments: [
        ...f.world().fleet!.deployments,
        { ownedShipId: 'owned-91', entityId: 'entity-91', captured: true },
      ],
    },
  });
  expect(f.played).toEqual([]);
});
