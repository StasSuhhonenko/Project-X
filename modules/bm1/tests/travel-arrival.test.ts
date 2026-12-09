/**
 * BM1 jump arrival (Page-1-93293.as + loadplayer heading) and session-seeded
 * entry encounters.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { nextRandomInteger } from '@engine/random/seeded-random';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import { ARRIVAL_PLANET_STAGE_POSITIONS, createTravelArrival } from '../features/travel/travel-arrival';
import { rules } from '../rules';
import { worldToSourceStage } from '../world/source-geometry';

const authored = JSON.parse(readFileSync('modules/bm1/public/game/module.json', 'utf8'));
const module = createGameModule(authored, rules);
const planet = { x: -6.8, y: 14.35 };

/** A uint32 state whose next random(3) draw is `value`. */
function stateDrawing(value: number): number {
  let state = 1;
  while (nextRandomInteger(state, 3).value !== value) state += 1;
  return state;
}

describe('BM1 travel arrival policy', () => {
  it('draws random(3) once and puts the planet at that source stage corner', () => {
    [1, 2].forEach(zoom =>
      [0, 1, 2].forEach(corner => {
        const randomState = stateDrawing(corner);
        const arrival = createTravelArrival({
          destinationSystemId: 12,
          planetPosition: planet,
          maximumSpeedPerFrame: 20,
          cameraZoom: zoom,
          randomState,
        });
        expect(arrival.randomState).toBe(nextRandomInteger(randomState, 3).state);
        const stage = worldToSourceStage(planet, arrival.position, zoom);
        expect(stage.x).toBeCloseTo(ARRIVAL_PLANET_STAGE_POSITIONS[corner]!.x, 9);
        expect(stage.y).toBeCloseTo(ARRIVAL_PLANET_STAGE_POSITIONS[corner]!.y, 9);
      })
    );
  });

  it('keeps loadplayer heading with the undefined mxx read as 0 (Flash Player 6)', () => {
    const headings = [0, 1, 2].map(
      corner =>
        createTravelArrival({
          destinationSystemId: 12,
          planetPosition: planet,
          maximumSpeedPerFrame: 20,
          cameraZoom: 1,
          randomState: stateDrawing(corner),
        }).rotationDegrees
    );
    expect(headings).toEqual([-41, 41, 229]);
  });

  it('arrives at the full forward maximum: impulse for impulse ships, warp for warp ships', () => {
    const at = (maximumSpeedPerFrame: number, cameraZoom = 1) =>
      createTravelArrival({
        destinationSystemId: 1,
        planetPosition: planet,
        maximumSpeedPerFrame,
        cameraZoom,
        randomState: 9,
      });
    expect(at(20)).toMatchObject({ speedPerFrame: -20, flightMode: 'impulse' });
    expect(at(50)).toMatchObject({ speedPerFrame: -50, flightMode: 'warp' });
    // The impulse-only guard holds at every zoom.
    expect(at(20, 4)).toMatchObject({ speedPerFrame: -20, flightMode: 'impulse' });
    // A maximum-25 ship is warp-capable, but arriving at exactly -25 is not
    // below native -25: mode follows actual speed, as in the source.
    expect(at(25)).toMatchObject({ speedPerFrame: -25, flightMode: 'impulse' });
    expect(at(25, 2)).toMatchObject({ speedPerFrame: -25, flightMode: 'warp' });
  });
});

describe('BM1 real jump', () => {
  it('re-enters away from the planet, moving at full speed, even after a stationary departure', () => {
    // Fuel the Earth Officer for Vulcan, to meet the trip's fuel requirement.
    const fueled = structuredClone(authored);
    fueled.starts[0].player.resources.antimatter = 6;
    const store = createAppStore(createGameModule(fueled, rules));
    store.getState().startGame('earth-officer');
    const departure = selectPlayerEntity(store.getState().world!);
    expect(departure.motion.speedPerFrame).toBe(0);
    store.getState().selectDestination({ destinationSystemId: 12 });
    const arrived = store.getState().travelToSelectedDestination()!;
    const player = selectPlayerEntity(arrived);
    const vessel = module.catalog.getShipDefinition(player.definitionId)!;
    expect(player.location.systemId).toBe(12);
    expect(player.motion).toEqual({ speedPerFrame: -vessel.maximumSpeedPerFrame, flightMode: 'impulse' });
    const planetEntity = arrived.entities.find(entity => entity.kind === 'planet')!;
    const stage = worldToSourceStage(planetEntity.location.position, player.location.position, arrived.cameraZoom);
    expect(ARRIVAL_PLANET_STAGE_POSITIONS.slice(0, 3)).toContainEqual({
      x: expect.closeTo(stage.x, 9),
      y: expect.closeTo(stage.y, 9),
    });
  });
});

describe('BM1 session-seeded Earth entry', () => {
  /** Klingon (government 2) encounter ships at a fresh Earth Officer start. */
  const klingons = (seed?: number) => {
    const store = createAppStore(module, seed === undefined ? {} : { sessionSeed: () => seed });
    store.getState().startGame('earth-officer');
    return store
      .getState()
      .world!.entities.filter(entity => entity.kind === 'npc-ship' && entity.encounter && entity.governmentId === 2)
      .length;
  };

  it('no longer rolls the same Klingon fleet for every new game', () => {
    // Unseeded starts stay reproducible for fixtures (this one is a 10-ship fleet).
    expect(klingons()).toBe(klingons());
    const counts = Array.from({ length: 40 }, (_, index) => klingons((0x9e3779b9 * (index + 1)) >>> 0));
    // Source odds: a fleet on 1 entry in 5, plus occasional single raiders.
    expect(counts.filter(count => count === 0).length).toBeGreaterThan(10);
    expect(counts.some(count => count > 0)).toBe(true);
  });
});
