/**
 * Temporary Three.js scene: a star with one orbiting planet in the angled view.
 * It proves this module renders through its own scene while reusing the
 * engine's camera and GPU-resource helpers. The slice's system view replaces it.
 *
 * The camera is sized once at mount; the placeholder does not follow window
 * resizes. The orbit is decoration driven by display time, not simulation.
 */
import { createThreeCamera } from '@engine/rendering/three/camera';
import { createThreeResources } from '@engine/rendering/three/resources';
import {
  AmbientLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PointLight,
  Scene,
  SphereGeometry,
  WebGLRenderer,
} from 'three';

/** Scene units are arbitrary here; the slice defines contracted metres. */
const STAR_RADIUS = 60;
const PLANET_RADIUS = 18;
const ORBIT_RADIUS = 240;
const ORBIT_PERIOD_MS = 25_000;

export type PlaceholderSceneStart =
  | { readonly kind: 'running'; readonly dispose: () => void }
  | { readonly kind: 'failed'; readonly message: string };

/**
 * Starts the scene, or reports why it could not start. WebGL can be unavailable
 * or refuse a context. By then `mountGame` has already resolved, so the host's
 * startup message cannot report the failure; the caller must show it.
 */
export function startPlaceholderScene(container: HTMLElement): PlaceholderSceneStart {
  try {
    return { kind: 'running', dispose: mountPlaceholderScene(container) };
  } catch (error) {
    return { kind: 'failed', message: error instanceof Error ? error.message : String(error) };
  }
}

/** Draws into `container` until the returned function releases the GPU resources. */
function mountPlaceholderScene(container: HTMLElement): () => void {
  const viewport = { width: Math.max(1, container.clientWidth), height: Math.max(1, container.clientHeight) };
  const renderer = new WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(viewport.width, viewport.height);
  container.appendChild(renderer.domElement);

  const resources = createThreeResources();
  const star = new Mesh(
    resources.geometry(new SphereGeometry(STAR_RADIUS, 48, 24)),
    resources.material(new MeshBasicMaterial({ color: 0xffd27a }))
  );
  const planet = new Mesh(
    resources.geometry(new SphereGeometry(PLANET_RADIUS, 32, 16)),
    resources.material(new MeshStandardMaterial({ color: 0x3d7bd9, roughness: 0.8 }))
  );
  const scene = new Scene();
  // Zero decay keeps the star's light even across the orbit at these arbitrary units.
  scene.add(star, planet, new PointLight(0xfff1d0, 3, 0, 0), new AmbientLight(0x223344, 0.6));
  const view = createThreeCamera({ elevationDegrees: 55, azimuthDegrees: 0, worldUnitsPerPixel: 0.6 }, viewport);

  let frame = requestAnimationFrame(function draw(time: number) {
    const angle = (time / ORBIT_PERIOD_MS) * Math.PI * 2;
    planet.position.set(Math.cos(angle) * ORBIT_RADIUS, 0, Math.sin(angle) * ORBIT_RADIUS);
    renderer.render(scene, view.camera);
    frame = requestAnimationFrame(draw);
  });

  return () => {
    cancelAnimationFrame(frame);
    try {
      resources.dispose();
    } finally {
      renderer.dispose();
      renderer.domElement.remove();
    }
  };
}
