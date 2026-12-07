/** Acceptance-only pilot. Uses the same selection, steering, throttle and fire
 * intents as the keyboard; it never edits live or saved world state. Sequential
 * ticks are necessary because actual navigation/recharge/cooldown gate shots. */
import type { GameModule } from '@engine/content/game-module';
import type { PlayerControls } from '@engine/simulation/commands/player-controls';
import { selectPlayerEntity, type WorldState } from '@engine/simulation/model/world-state';

/** Only these read/intent capabilities enter the acceptance pilot. It receives
 * neither a store mutation API nor an application implementation dependency. */
interface PilotSession {
  getState(): {
    readonly world: WorldState | null;
    selectTarget(id: string): void;
    advanceWorld(controls: PlayerControls): void;
  };
}

export function advancePilot(store: PilotSession, game: GameModule, targetId: string, fire = true) {
  const world = store.getState().world!;
  const target = world.entities.find(entity => entity.id === targetId);
  if (!target) throw new Error(`Missing pilot target ${targetId}.`);
  const player = selectPlayerEntity(world);
  const dx = target.location.position.x - player.location.position.x;
  const dy = target.location.position.y - player.location.position.y;
  const angle = (((Math.atan2(dx, -dy) * 180) / Math.PI - player.location.rotationDegrees + 540) % 360) - 180;
  const distance = Math.hypot(dx, dy);
  const turn = game.catalog.getShipDefinition(player.definitionId)!.turnDegreesPerFrame;
  const aligned = Math.abs(angle) < 15;
  store.getState().advanceWorld({
    firePrimary: fire,
    turnLeft: angle < -turn / 2,
    turnRight: angle > turn / 2,
    accelerate: aligned && distance > 160 && player.motion.speedPerFrame > -18,
    decelerate: !aligned || distance < 180,
  });
}

/** Returns real tick count; stopBeforeLethal preserves one final ordinary shot
 * for live production-browser generation, rather than forging a partial save. */
export function destroyThroughCommands(
  store: PilotSession,
  game: GameModule,
  targetId: string,
  stopBeforeLethal = false
) {
  store.getState().selectTarget(targetId);
  let ticks = 0;
  while (ticks < 50000) {
    const target = store.getState().world!.entities.find(entity => entity.id === targetId);
    if (!target) return ticks;
    if (stopBeforeLethal && target.kind === 'station' && target.combat!.strength <= 3) return ticks;
    advancePilot(store, game, targetId);
    ticks += 1;
  }
  throw new Error(`Pilot failed to destroy ${targetId} after ${ticks} actual ticks.`);
}
