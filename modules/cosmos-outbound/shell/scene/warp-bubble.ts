import {
  FrontSide,
  Mesh,
  ShaderMaterial,
  SphereGeometry,
  Vector2,
  WebGLRenderTarget,
  type Camera,
  type Object3D,
  type Scene,
  type WebGLRenderer,
} from 'three';
import { createThreeResources } from '@engine/rendering/three/resources';

export function createWarpBubble() {
  const resources = createThreeResources();
  const target = new WebGLRenderTarget(1, 1, { depthBuffer: true });
  const material = resources.material(
    new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: FrontSide,
      uniforms: {
        background: { value: target.texture },
        resolution: { value: new Vector2(1, 1) },
        strength: { value: 0 },
        time: { value: 0 },
      },
      vertexShader: `
      varying vec3 viewNormal;
      varying vec3 viewDirection;
      varying float front;
      void main() {
        vec4 eye = modelViewMatrix * vec4(position, 1.0);
        viewNormal = normalize(normalMatrix * normal);
        viewDirection = normalize(-eye.xyz);
        front = -normal.z;
        gl_Position = projectionMatrix * eye;
      }
    `,
      fragmentShader: `
      uniform sampler2D background;
      uniform vec2 resolution;
      uniform float strength;
      uniform float time;
      varying vec3 viewNormal;
      varying vec3 viewDirection;
      varying float front;
      void main() {
        vec3 n = normalize(viewNormal);
        float rim = pow(1.0 - abs(dot(n, normalize(viewDirection))), 2.0);
        // Distortion lives at the curved wall. The transparent centre leaves
        // the independently rendered ship and its interior calm.
        vec2 uv = gl_FragCoord.xy / resolution;
        float shimmer = 1.0 + 0.05 * sin(time * 2.0 + n.y * 16.0);
        vec2 offset = n.xy * rim * 0.018 * shimmer * strength;
        vec3 bent = texture2D(background, clamp(uv + offset, vec2(0.001), vec2(0.999))).rgb;
        vec3 tint = mix(vec3(0.95, 0.28, 0.24), vec3(0.25, 0.62, 1.0), smoothstep(-0.4, 0.4, front));
        gl_FragColor = vec4(bent + tint * rim * 0.25, strength * rim * 0.85);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    })
  );
  const root = new Mesh(resources.geometry(new SphereGeometry(1, 48, 32)), material);
  root.renderOrder = 10;
  root.visible = false;
  return {
    root,
    resize: (width: number, height: number) => {
      target.setSize(width, height);
      material.uniforms.resolution!.value.set(width, height);
    },
    update: (opacity: number, seconds: number) => {
      root.visible = opacity > 0.001;
      material.uniforms.strength!.value = opacity;
      material.uniforms.time!.value = seconds;
    },
    render: (renderer: WebGLRenderer, scene: Scene, camera: Camera, ship: Object3D) => {
      if (root.visible) {
        root.visible = false;
        const shipVisible = ship.visible;
        ship.visible = false;
        renderer.setRenderTarget(target);
        renderer.render(scene, camera);
        renderer.setRenderTarget(null);
        ship.visible = shipVisible;
        root.visible = true;
      }
      renderer.render(scene, camera);
    },
    dispose: () => {
      target.dispose();
      resources.dispose();
    },
  };
}
