import type { GeneratedStation } from '@engine/simulation/contracts/construction-rules';

/** Every attempt consumes seven draws, including types without source definitions. */
export function generateStationRequest(
  draw: (bound: number) => number,
  structures: readonly Readonly<{ id: number; constructionScale: number }>[]
): GeneratedStation | null {
  const structureDefinitionId = draw(40) + 70;
  // Source coordinates are planet-relative world units, independent of camera zoom.
  const positionOffset = { x: draw(1000) - draw(1000), y: draw(1000) - draw(1000) };
  const rotationDegrees = draw(360);
  const name = 'S-' + draw(1000);
  if (structureDefinitionId > 90) return null;
  const structure = structures.find(row => row.id === structureDefinitionId);
  if (!structure) throw Error('Generated station structure must be declared.');
  return {
    structureDefinitionId,
    positionOffset,
    rotationDegrees,
    name,
    initialProgress: -structure.constructionScale * 100,
  };
}
