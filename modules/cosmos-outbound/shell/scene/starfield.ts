import { BufferGeometry, Float32BufferAttribute, Points, PointsMaterial } from 'three';
import { createThreeResources } from '@engine/rendering/three/resources';

export function createStarfield() {
  const resources = createThreeResources();
  // Fixed distant sky in camera coordinates: translation produces no streaks
  // or false parallax. The deterministic distribution is cosmetic only.
  const positions = Array.from({ length: 950 }, (_, index) => {
    const x = ((index * 0.61803398875) % 1) - 0.5;
    const y = ((index * index * 0.41421356237) % 1) - 0.5;
    return [x, y, -1_000_000];
  }).flat();
  const geometry = resources.geometry(new BufferGeometry());
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  const root = new Points(
    geometry,
    resources.material(
      new PointsMaterial({
        color: 0xa9bfd8,
        size: 1.4,
        sizeAttenuation: false,
        depthWrite: false,
        toneMapped: false,
      })
    )
  );
  root.frustumCulled = false;
  root.renderOrder = -10;
  return {
    root,
    resize: (width: number, height: number) => root.scale.set(width, height, 1),
    dispose: resources.dispose,
  };
}
