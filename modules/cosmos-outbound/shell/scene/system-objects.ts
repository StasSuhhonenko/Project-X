import {
  AdditiveBlending,
  AmbientLight,
  CanvasTexture,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PointLight,
  RingGeometry,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
} from 'three';
import { modelYaw } from '@engine/rendering/three/camera';
import { createThreeResources } from '@engine/rendering/three/resources';
import type { SystemContent } from '../../world/content-schema';
import { headingTowards, railStationPosition, type Position } from '../../world/geometry';
import type { ModelBank, ModelName } from './models';
import { minimumSizeScale, type ScreenObject } from './scene-math';
import { SHIP_LAYER } from './spacetime-effects';

export function createSystemObjects(system: SystemContent, models: ModelBank, overlay: HTMLElement) {
  const resources = createThreeResources();
  const root = new Group();
  const objects: {
    id: string;
    position: Position;
    root: Group;
    diameter: number;
    highlight: Mesh;
    label: HTMLElement | null;
  }[] = [];
  const addObject = (id: string, name: string | null, kind: ModelName, position: Position, heading: number) => {
    const model = models.instantiate(kind);
    const group = new Group();
    group.position.set(position.x, 0, position.y);
    model.root.rotation.y = modelYaw(heading);
    group.add(model.root);
    const highlight = new Mesh(
      resources.geometry(new RingGeometry(model.diameter * 0.65, model.diameter * 0.72, 48)),
      resources.material(
        new MeshBasicMaterial({ color: 0xffd074, side: DoubleSide, depthTest: false, transparent: true, opacity: 0.95 })
      )
    );
    highlight.rotation.x = -Math.PI / 2;
    highlight.renderOrder = 5;
    group.add(highlight);
    root.add(group);
    const label = name ? document.createElement('span') : null;
    if (label) {
      label.textContent = name;
      Object.assign(label.style, {
        position: 'absolute',
        top: '0',
        left: '0',
        whiteSpace: 'nowrap',
        font: '12px system-ui, sans-serif',
        color: '#cfdeeb',
        textShadow: '0 1px 4px #000, 0 0 8px #000',
        pointerEvents: 'none',
      });
      overlay.appendChild(label);
    }
    objects.push({ id, position, root: group, diameter: model.diameter, highlight, label });
  };
  system.stations.forEach(station =>
    addObject(station.id, station.name, 'trading-station', station.position, station.exit.heading)
  );
  system.rails.forEach(rail =>
    rail.stationIds.forEach((id, index) => {
      // Both directions use the same arch axis; the model's forward axis is -Z.
      addObject(id, null, 'rail-station', railStationPosition(rail, index), headingTowards(rail.start, rail.end));
    })
  );
  addObject(system.port.id, system.port.name, 'chord-port', system.port.position, system.port.exit.heading);

  const sphere = resources.geometry(new SphereGeometry(1, 40, 24));
  const star = new Mesh(sphere, resources.material(new MeshBasicMaterial({ color: 0xffdda0, toneMapped: false })));
  star.position.set(system.star.position.x, 0, system.star.position.y);
  star.scale.setScalar(system.star.radius);
  const planet = new Mesh(
    sphere,
    resources.material(new MeshStandardMaterial({ color: 0x426e98, roughness: 0.86, metalness: 0.05 }))
  );
  planet.position.set(system.planet.position.x, 0, system.planet.position.y);
  planet.scale.setScalar(system.planet.radius);
  // Contracted distances span hundreds of kilometres. Constant falloff keeps
  // the single star useful as illumination throughout this stylised system.
  const light = new PointLight(0xffe6bc, 3, 0, 0);
  light.position.copy(star.position);
  const ambient = new AmbientLight(0x7589a7, 0.55);
  // The ship is sometimes drawn in a pass of its own; it keeps the same light.
  [light, ambient].forEach(item => item.layers.enable(SHIP_LAYER));
  root.add(star, planet, light, ambient);

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d');
  if (!context) {
    resources.dispose();
    throw new Error('Could not create the star glow.');
  }
  const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(255,221,150,0.75)');
  gradient.addColorStop(0.25, 'rgba(255,179,80,0.3)');
  gradient.addColorStop(1, 'rgba(255,130,40,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  const glowTexture = new CanvasTexture(canvas);
  const glow = new Sprite(
    resources.material(
      new SpriteMaterial({
        map: glowTexture,
        blending: AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      })
    )
  );
  glow.position.copy(star.position);
  glow.scale.setScalar(system.star.radius * 6);
  root.add(glow);

  return {
    root,
    update: (
      metresPerPixel: number,
      selectedId: string | null,
      project: (point: Position, radius: number) => Omit<ScreenObject, 'id' | 'radius'>
    ): readonly ScreenObject[] =>
      objects.map(object => {
        const scale = minimumSizeScale(object.diameter, 32, metresPerPixel);
        object.root.scale.setScalar(scale);
        object.highlight.visible = selectedId === object.id;
        // Use the same CSS pixel radius for viewport clipping and selection.
        const radius = (object.diameter * scale) / 2 / metresPerPixel;
        const point = project(object.position, radius);
        if (object.label) {
          object.label.hidden = !point.visible;
          object.label.style.transform = `translate(${point.x}px, ${point.y + 26}px) translateX(-50%)`;
          object.label.style.color = selectedId === object.id ? '#ffda8b' : '#cfdeeb';
        }
        return { id: object.id, ...point, radius };
      }),
    dispose: () => {
      objects.forEach(object => object.label?.remove());
      root.clear();
      resources.dispose();
      glowTexture.dispose();
    },
  };
}
