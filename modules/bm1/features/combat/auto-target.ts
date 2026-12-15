/** Source target scan uses Manhattan distance and two different reference points. */
import type { FireTargetContext } from '@engine/simulation/features/fire-target';
import { worldToSourceStage } from '../../world/source-geometry';

export function autoTarget(context: FireTargetContext, enabled: boolean): string | null {
  const pick = context.candidates.reduce<{ id: string; x: number; y: number } | null>((selected, candidate) => {
    if (enabled && candidate.governmentId === 16) return selected;
    const point = worldToSourceStage(candidate.position, context.playerPosition, context.cameraZoom);
    if (point.x === 0) return selected;
    // The original compares the candidate from (298,195) with the pick from
    // (195,195). Keep that asymmetry, including its order-dependent results.
    if (
      selected &&
      Math.abs(point.x - 298) + Math.abs(point.y - 195) >= Math.abs(selected.x - 195) + Math.abs(selected.y - 195)
    )
      return selected;
    return { id: candidate.id, ...point };
  }, null);
  return pick?.id ?? null;
}

export const selectFireTarget = (context: FireTargetContext): string | null => autoTarget(context, true);
