import {
  HalfFloatType,
  Matrix4,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
  type Camera,
  type WebGLRenderer,
} from 'three';
import { createThreeResources } from '@engine/rendering/three/resources';
import type { Position } from '../../world/geometry';

/**
 * The ship and the lights that reach it live on this layer as well as the
 * default one. Effects redraw the ship on top of the bent scene, because the
 * ship rides in the calm, flat interior and is never lensed itself.
 */
export const SHIP_LAYER = 1;

/** Distances are contracted world metres on the flight plane; strengths run from 0 to 1. */
export type SpacetimeFrame = Readonly<{
  ship: Position;
  /** Flight-plane heading in degrees; zero points along negative y. */
  heading: number;
  bubble: number;
  bubbleRadius: number;
  grid: number;
  throat: number;
  throatRadius: number;
  gridSpacing: number;
  /** Display clock in seconds; it only animates the patterns. */
  seconds: number;
}>;

const isActive = (frame: SpacetimeFrame): boolean => Math.max(frame.bubble, frame.grid, frame.throat) > 0.001;

/**
 * Full-screen spacetime distortion for the rail bubble and the chord opening.
 * The scene is drawn without the ship into a texture; a screen pass bends each
 * pixel's flight-plane point and samples the texture there, then the ship is
 * drawn on top. When no effect is visible the scene renders in a single pass.
 */
export function createSpacetimeEffects() {
  const resources = createThreeResources();
  const target = new WebGLRenderTarget(1, 1, { depthBuffer: true, samples: 4, type: HalfFloatType });
  const material = resources.material(
    new ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        sceneTexture: { value: target.texture },
        viewProjection: { value: new Matrix4() },
        inverseViewProjection: { value: new Matrix4() },
        ship: { value: new Vector2() },
        forward: { value: new Vector2(0, -1) },
        bubble: { value: 0 },
        bubbleRadius: { value: 1 },
        grid: { value: 0 },
        throat: { value: 0 },
        throatRadius: { value: 1 },
        gridSpacing: { value: 1 },
        time: { value: 0 },
      },
      vertexShader: `
      varying vec2 screenUv;
      void main() {
        screenUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
      fragmentShader: `
      uniform sampler2D sceneTexture;
      uniform mat4 viewProjection;
      uniform mat4 inverseViewProjection;
      uniform vec2 ship;
      uniform vec2 forward;
      uniform float bubble;
      uniform float bubbleRadius;
      uniform float grid;
      uniform float throat;
      uniform float throatRadius;
      uniform float gridSpacing;
      uniform float time;
      varying vec2 screenUv;

      // Alcubierre wall steepness, in inverse bubble radii.
      const float WALL = 4.0;
      // How far the interior is carried, in bubble radii. Below half the wall
      // width the mapping never folds, so the walls compress and stretch space
      // without tearing it.
      const float CARRY = 0.32;

      // Flight-plane point (world x, z) seen at this screen position.
      vec2 planePoint(vec2 uv) {
        vec2 ndc = uv * 2.0 - 1.0;
        vec4 near = inverseViewProjection * vec4(ndc, -1.0, 1.0);
        vec4 far = inverseViewProjection * vec4(ndc, 1.0, 1.0);
        near /= near.w;
        far /= far.w;
        return mix(near.xyz, far.xyz, near.y / (near.y - far.y)).xz;
      }

      vec2 screenPoint(vec2 plane) {
        vec4 clip = viewProjection * vec4(plane.x, 0.0, plane.y, 1.0);
        return clip.xy / clip.w * 0.5 + 0.5;
      }

      // Alcubierre's shape function: one in the interior, zero far away.
      float shape(float r) {
        return (tanh(WALL * (r + 1.0)) - tanh(WALL * (r - 1.0))) / (2.0 * tanh(WALL));
      }

      float shapeSlope(float r) {
        float inner = 1.0 / cosh(WALL * (r + 1.0));
        float outer = 1.0 / cosh(WALL * (r - 1.0));
        return WALL * (inner * inner - outer * outer) / (2.0 * tanh(WALL));
      }

      // Antialiased lines at whole-number coordinates, about one pixel wide.
      float gridLines(vec2 coordinates) {
        vec2 width = max(fwidth(coordinates), vec2(1e-5));
        vec2 distanceToLine = abs(fract(coordinates - 0.5) - 0.5) / width;
        return 1.0 - min(min(distanceToLine.x, distanceToLine.y), 1.0);
      }

      void main() {
        vec2 point = planePoint(screenUv);
        vec2 source = point;
        vec3 overlay = vec3(0.0);
        float shade = 0.0;

        // Rail bubble. The shift vector of the Alcubierre metric carries the
        // interior forward: space compresses through the front wall and
        // stretches through the rear wall, which the bent background and the
        // grid below show directly.
        vec2 across = vec2(-forward.y, forward.x);
        vec2 offset = (point - ship) / bubbleRadius;
        vec2 local = vec2(dot(offset, forward), dot(offset, across));
        float r = length(local);
        source -= CARRY * bubbleRadius * bubble * shape(r) * forward;
        if (bubble > 0.001) {
          vec2 carried = (source - ship) / (bubbleRadius / 3.0);
          // Space flows backwards through the bubble at a calm, readable rate.
          vec2 cells = vec2(dot(carried, forward) + time * 0.35, dot(carried, across));
          float ahead = local.x / max(r, 1e-3);
          // A faint stylised Doppler cue: bluer ahead, redder behind.
          vec3 tint = mix(vec3(1.0, 0.32, 0.22), vec3(0.3, 0.62, 1.0), smoothstep(-0.6, 0.6, ahead));
          float reach = (0.3 + 0.7 * smoothstep(0.2, 1.0, r)) * (1.0 - smoothstep(1.5, 2.5, r));
          overlay += tint * gridLines(cells) * reach * bubble * 0.5;
          overlay += tint * abs(shapeSlope(r)) * bubble * 0.09;
        }

        // Chord opening. The brane is drawn down into the bulk beneath the
        // ship: sampling is pushed outward so nearby space falls into the
        // throat, and ripples run outward across the brane while it opens.
        vec2 fromShip = point - ship;
        float rho = length(fromShip) / throatRadius;
        if (throat > 0.001 || grid > 0.001) {
          vec2 outward = fromShip / max(length(fromShip), 1e-3);
          float front = throat * 7.0;
          float wave = sin(rho * 6.0 - time * 8.0) * exp(-0.35 * rho) * (1.0 - smoothstep(front - 1.5, front, rho));
          // A near well, a gentle far pull that bends geodesics across the
          // view, and the ripple. Their slopes stay small enough together that
          // the mapping never folds over.
          float pull = 0.7 * exp(-0.6 * rho * rho) + 0.35 / (1.0 + rho) + 0.05 * wave;
          source += outward * throatRadius * throat * pull;
          float hole = 0.7 * throat;
          float inside = 1.0 - smoothstep(hole * 0.55, hole, rho);
          vec3 violet = vec3(0.55, 0.5, 1.0);
          float sheet = grid * (1.0 - inside * throat) * (0.38 + 0.6 * max(wave, 0.0) * throat);
          overlay += violet * gridLines(source / gridSpacing) * sheet;
          vec3 cyan = vec3(0.45, 0.8, 1.0);
          overlay += cyan * throat * exp(-pow((rho - hole) / 0.12, 2.0)) * 0.7;
          // Ripple crests glow as rings spreading out from the opening.
          overlay += cyan * grid * throat * (1.0 - inside) * pow(max(wave, 0.0), 3.0) * 0.9;
          shade = inside * throat;
        }

        vec3 color = texture2D(sceneTexture, clamp(screenPoint(source), vec2(0.001), vec2(0.999))).rgb;
        // The open throat looks into the dark bulk.
        color = mix(color, vec3(0.006, 0.002, 0.02), shade);
        gl_FragColor = vec4(color + overlay, 1.0);
        #include <colorspace_fragment>
      }
    `,
    })
  );
  const quad = new Mesh(resources.geometry(new PlaneGeometry(2, 2)), material);
  quad.frustumCulled = false;
  const screen = new Scene();
  screen.add(quad);
  const screenCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const uniforms = material.uniforms;

  return {
    resize: (width: number, height: number) => target.setSize(width, height),
    render: (renderer: WebGLRenderer, scene: Scene, camera: Camera, frame: SpacetimeFrame) => {
      if (!isActive(frame)) {
        renderer.render(scene, camera);
        return;
      }
      const layers = camera.layers.mask;
      const background = scene.background;
      const autoClear = renderer.autoClear;
      try {
        camera.layers.disable(SHIP_LAYER);
        renderer.setRenderTarget(target);
        renderer.render(scene, camera);
        renderer.setRenderTarget(null);

        const radians = (frame.heading * Math.PI) / 180;
        uniforms.viewProjection!.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        uniforms.inverseViewProjection!.value.copy(uniforms.viewProjection!.value).invert();
        uniforms.ship!.value.set(frame.ship.x, frame.ship.y);
        uniforms.forward!.value.set(Math.sin(radians), -Math.cos(radians));
        uniforms.bubble!.value = frame.bubble;
        uniforms.bubbleRadius!.value = Math.max(1, frame.bubbleRadius);
        uniforms.grid!.value = frame.grid;
        uniforms.throat!.value = frame.throat;
        uniforms.throatRadius!.value = Math.max(1, frame.throatRadius);
        uniforms.gridSpacing!.value = Math.max(1, frame.gridSpacing);
        uniforms.time!.value = frame.seconds;
        renderer.render(screen, screenCamera);

        // Redraw only the ship over the bent image, keeping its lighting.
        scene.background = null;
        renderer.autoClear = false;
        camera.layers.set(SHIP_LAYER);
        renderer.clearDepth();
        renderer.render(scene, camera);
      } finally {
        renderer.setRenderTarget(null);
        camera.layers.mask = layers;
        scene.background = background;
        renderer.autoClear = autoClear;
      }
    },
    dispose: () => {
      target.dispose();
      resources.dispose();
    },
  };
}
