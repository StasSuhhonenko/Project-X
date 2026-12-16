/** Source sound policy stays in the module; positions are logical stage pixels. */
import { worldToScreen } from '@engine/rendering/shared/world-camera';
import type { Position } from '@engine/simulation/model/entity-components';
import { PLAYER_STAGE_ANCHOR } from '../../world/source-geometry';
import { soundContent, type SoundId } from './sound-content';

export type SoundViewport = Parameters<typeof worldToScreen>[2];

const weaponSounds = new Map(Object.entries(soundContent.weaponSounds).map(([id, sound]) => [Number(id), sound]));

/** Strict source bounds extend beyond the stage; CSS size and DPR do not apply. */
export function isSoundOnStage(position: Position): boolean {
  return position.x > -50 && position.y > -50 && position.y < 550 && position.x < 700;
}

export function soundStagePosition(
  position: Position,
  camera: Position,
  zoom: number,
  viewport: SoundViewport
): Position {
  return worldToScreen(
    position,
    camera,
    { ...viewport, cameraAnchor: viewport.cameraAnchor ?? PLAYER_STAGE_ANCHOR },
    zoom
  );
}

/** Tractor tests the newly attached clip before positioning it: its origin is
 * stage zero for that test. Pulse and cloak factories have no stage gate. */
export function weaponSound(weaponId: number, stagePosition: Position, tractorEmitted = false): SoundId | null {
  const binding = weaponSounds.get(weaponId);
  if (!binding) return null;
  if (binding.gate === 'none') return binding.sound;
  if (binding.gate === 'tractor') return tractorEmitted ? binding.sound : null;
  return isSoundOnStage(stagePosition) ? binding.sound : null;
}
