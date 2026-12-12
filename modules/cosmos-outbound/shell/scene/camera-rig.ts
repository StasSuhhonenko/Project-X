import { Vector3 } from 'three';
import { createThreeCamera } from '@engine/rendering/three/camera';
import type { Position } from '../../world/geometry';
import { easeViewWidth } from './scene-math';

export function createCameraRig(viewport: { width: number; height: number }, initialWidth: number) {
  const view = createThreeCamera({ elevationDegrees: 55, azimuthDegrees: 0, worldUnitsPerPixel: 1 }, viewport);
  let width = initialWidth;
  const target = new Vector3();
  const direction = new Vector3(0, Math.sin((55 * Math.PI) / 180), Math.cos((55 * Math.PI) / 180));
  const projected = new Vector3();
  return {
    camera: view.camera,
    update: (position: Position, targetWidth: number, seconds: number) => {
      width = easeViewWidth(width, targetWidth, seconds);
      view.update(position, width / viewport.width);
      target.set(position.x, 0, position.y);
      // The shared helper's short camera offset suits small scenes. Large bodies
      // need a distant eye and a wider depth range, without changing projection.
      const distance = Math.max(100_000, width * 2);
      view.camera.position.copy(target).addScaledVector(direction, distance);
      view.camera.far = distance + 2_000_000;
      view.camera.updateProjectionMatrix();
      view.camera.updateMatrixWorld(true);
      return width / viewport.width;
    },
    project: (position: Position, radius = 0) => {
      projected.set(position.x, 0, position.y).project(view.camera);
      const x = ((projected.x + 1) * viewport.width) / 2;
      const y = ((1 - projected.y) * viewport.height) / 2;
      return {
        x,
        y,
        visible:
          Math.abs(projected.z) <= 1 &&
          x >= -radius &&
          x <= viewport.width + radius &&
          y >= -radius &&
          y <= viewport.height + radius,
      };
    },
  };
}
