/** Scene-owned sound observation; history is consumed before attempting playback. */
import { selectAsteroids } from '@engine/features/asteroids/asteroids-view';
import { actorCombat, isDecisionActor } from '@engine/simulation/model/decision-actor';
import { equipmentArmaments } from '@engine/simulation/model/equipment-state';
import { selectPlayerEntity, type WorldState } from '@engine/simulation/model/world-state';
import type { SoundPlayer } from '@engine/ui/sound-player';
import type { WorldPublicationSource } from '@engine/ui/world-publication-source';
import { getProjectileFlight } from '../combat/projectile-rules';
import { soundContent, type SoundId } from './sound-content';
import { isSoundOnStage, soundStagePosition, weaponSound, type SoundViewport } from './sound-triggers';

/** UI wrappers own authored press and confirmed-outcome cues. World effects
 * arrive synchronously, so React batching never drops intermediate ticks.
 * Disabling still advances the baseline; reveal and activation never replay it. */
export function createSoundSession(
  source: WorldPublicationSource | undefined,
  player: SoundPlayer,
  viewport: SoundViewport,
  enabled: () => boolean = () => true
) {
  let baseline = source?.getSnapshot() ?? { world: null, sessionRevision: 0 };
  let disposed = false;
  const effects = new Set(
    soundContent.sounds.filter(row => row.kind === 'effect' && row.status === 'available').map(row => row.id)
  );
  const cues = new Map<SoundId, ReturnType<SoundPlayer['cue']>>();
  const play = (id: SoundId) => {
    if (disposed || !enabled() || !effects.has(id)) return;
    let cue = cues.get(id);
    if (!cue) {
      cue = player.cue(id);
      cues.set(id, cue);
    }
    cue.play();
  };
  const observe = (before: WorldState, world: WorldState) => {
    const oldAsteroids = new Map((selectAsteroids(before) ?? []).map(asteroid => [asteroid.id, asteroid]));
    (selectAsteroids(world) ?? []).forEach(asteroid => {
      const old = oldAsteroids.get(asteroid.id);
      if (old && old.phase !== 'harvesting' && asteroid.phase === 'harvesting') play('beam');
    });
    const previous = selectPlayerEntity(before);
    const current = selectPlayerEntity(world);
    const stage = (position: { readonly x: number; readonly y: number }) =>
      soundStagePosition(position, current.location.position, world.cameraZoom, viewport);
    if (world.selectedTargetEntityId !== null && world.selectedTargetEntityId !== before.selectedTargetEntityId)
      play('comp1');
    if (!previous.condition.repairing && current.condition.repairing) play('launch');
    const notice = current.feedback.notice;
    if (notice && notice.sequence > (previous.feedback.notice?.sequence ?? 0) && notice.code === 'power-failure')
      play('powerfail');

    const oldActors = new Map(before.entities.map(actor => [actor.id, actor]));
    world.entities.forEach(actor => {
      const old = oldActors.get(actor.id);
      if (!old || !isDecisionActor(old) || !isDecisionActor(actor)) return;
      if (actorCombat(old).hail !== 'delivered' && actorCombat(actor).hail === 'delivered') play('comm');
      if (actor.kind !== 'npc-ship' || old.kind !== 'npc-ship') return;
      if (!old.departure && actor.departure?.notice && isSoundOnStage(stage(actor.location.position)))
        play('enterwarp');
    });

    const oldDeaths = new Set(
      before.tick === world.tick ? before.actorDeathEvents.map(event => event.actorEntityId) : []
    );
    world.actorDeathEvents.filter(event => !oldDeaths.has(event.actorEntityId)).forEach(() => play('explode'));

    const oldProjectiles = new Set(before.projectiles.map(projectile => projectile.id));
    world.projectiles
      .filter(projectile => !oldProjectiles.has(projectile.id))
      .forEach(projectile => {
        const id = weaponSound(projectile.weaponDefinitionId, stage(projectile.position));
        if (id) play(id);
      });
    if (world.tick > before.tick)
      world.npcBeamEvents.forEach(event => {
        const id = weaponSound(event.weaponDefinitionId, stage(event.origin));
        if (id) play(id);
      });

    // Shots are accepted only inside a tick. A same-tick publication can be a
    // rollback to an earlier world whose last shot would otherwise look new.
    if (world.tick === before.tick) return;
    const oldChannels = equipmentArmaments(previous);
    equipmentArmaments(current).forEach((channel, index) => {
      const old = oldChannels[index];
      const shot = channel.lastAcceptedShot;
      if (!old || !shot || shot.sequence <= old.shotSequence || old.weaponDefinitionId !== channel.weaponDefinitionId)
        return;
      // Projectile identity diff above covers all emitters, including player fire.
      if (getProjectileFlight(shot.weaponDefinitionId)) return;
      if (soundContent.weaponSounds[String(shot.weaponDefinitionId)]?.gate === 'stage' && shot.targetEntityId === null)
        return;
      const tractor = world.specialEffects.some(
        effect =>
          effect.kind === 'tractor' &&
          effect.emitterEntityId === current.id &&
          effect.targetEntityId === shot.targetEntityId &&
          effect.spawnedTick === world.tick &&
          effect.weaponDefinitionId === shot.weaponDefinitionId &&
          !before.specialEffects.some(old => old.id === effect.id)
      );
      const id = weaponSound(shot.weaponDefinitionId, stage(current.location.position), tractor);
      if (id) play(id);
    });
  };
  const unsubscribe =
    source?.subscribe(publication => {
      const before = baseline;
      baseline = publication;
      const world = publication.world;
      if (
        disposed ||
        !enabled() ||
        !before.world ||
        !world ||
        before.sessionRevision !== publication.sessionRevision ||
        world.tick < before.world.tick ||
        world === before.world
      )
        return;
      if (selectPlayerEntity(world).location.systemId !== selectPlayerEntity(before.world).location.systemId) return;
      observe(before.world, world);
    }) ?? (() => {});
  return Object.freeze({
    play,
    dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribe();
      cues.forEach(cue => cue.stop());
      cues.clear();
    },
  });
}
