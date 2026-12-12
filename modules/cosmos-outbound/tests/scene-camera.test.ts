import { Plane, Raycaster, Vector2, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { modelYaw } from '@engine/rendering/three/camera';
import { createCameraRig } from '../shell/scene/camera-rig';
import { pickNearest } from '../shell/scene/scene-math';
import { headingTowards, railStationPosition } from '../world/geometry';

describe('system camera and model axes', () => {
  it('picks the visible edge of a station while its center is offscreen', () => {
    const rig = createCameraRig({ width: 1000, height: 600 }, 5000);
    rig.update({ x: 2510, y: 0 }, 5000, 0);
    const station = { id: 'station', radius: 20, ...rig.project({ x: 0, y: 0 }, 20) };
    expect(station.x).toBeCloseTo(-2);
    expect(pickNearest([station], 5, 282)).toBe('station');
    expect(rig.project({ x: -100, y: 0 }, 20).visible).toBe(false);
    expect(rig.project({ x: 2510, y: 3_000_000 }, 1_000_000).visible).toBe(false);
  });
  it('follows distant ship positions, keeps horizontal width exact and resizes its projection', () => {
    const viewport = { width: 1000, height: 600 };
    const rig = createCameraRig(viewport, 250_000);
    const position = { x: -325_000, y: 50_000 };
    expect(rig.update(position, 250_000, 0)).toBe(250);
    expect(rig.project(position).x).toBeCloseTo(500);
    expect(rig.project(position).y).toBeCloseTo(300);
    expect(rig.project(position).visible).toBe(true);
    expect(rig.project({ x: position.x + 125_000, y: position.y }).x).toBeCloseTo(1000);
    expect(rig.project({ x: position.x + 126_000, y: position.y }).visible).toBe(false);
    expect(Math.abs(new Vector3(0, 0, 3_000_000).project(rig.camera).z)).toBeGreaterThan(1);
    viewport.width = 500;
    viewport.height = 800;
    expect(rig.update(position, 250_000, 0)).toBe(500);
    const resized = rig.project(position);
    expect(resized.x).toBeCloseTo(250);
    expect(resized.y).toBeCloseTo(400);
  });

  it('maps a projected cursor back to the flight plane at both close and rail zoom', () => {
    const viewport = { width: 1200, height: 700 };
    [5_000, 250_000].forEach(width => {
      const rig = createCameraRig(viewport, width);
      const ship = { x: 325_000, y: 50_000 };
      rig.update(ship, width, 0);
      const world = { x: ship.x + width / 10, y: ship.y - width / 10 };
      const screen = rig.project(world);
      const ray = new Raycaster();
      ray.setFromCamera(
        new Vector2((screen.x / viewport.width) * 2 - 1, 1 - (screen.y / viewport.height) * 2),
        rig.camera
      );
      const hit = ray.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), 0), new Vector3());
      expect(hit?.x).toBeCloseTo(world.x);
      expect(hit?.z).toBeCloseTo(world.y);
    });
  });

  it('rotates the rail arch axis onto the authored rail, including reverse bearings', () => {
    const rail = {
      id: 'rail',
      name: 'Line',
      start: { x: 10, y: 20 },
      end: { x: -300, y: 100 },
      stationIds: ['a', 'b', 'c', 'd', 'e', 'f'],
    };
    const heading = headingTowards(rail.start, rail.end);
    const forward = new Vector3(0, 0, -1).applyAxisAngle(new Vector3(0, 1, 0), modelYaw(heading));
    const alongRail = new Vector3(rail.end.x - rail.start.x, 0, rail.end.y - rail.start.y).normalize();
    expect(forward.distanceTo(alongRail)).toBeLessThan(1e-12);
    expect(railStationPosition(rail, 0)).toEqual(rail.start);
    expect(railStationPosition(rail, 5)).toEqual(rail.end);
  });
});
