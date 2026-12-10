import { describe, expect, it } from 'vitest';
import published from '../public/game/module.json';
import { minimapMarkerAt, minimapView } from '../shell/hud/minimap-view';
import { GameContentSchema } from '../world/content-schema';
import { createNewGame, type GameState } from '../world/game-state';

const content = GameContentSchema.parse(published);
const docked = createNewGame(content);
const flying = (position: { x: number; y: number }, heading = 90): GameState => ({
  ...docked,
  ship: { ...docked.ship, position, heading },
  travel: { mode: 'manoeuvre' },
});
const marker = (view: ReturnType<typeof minimapView>, id: string) => view.markers.find(item => item.id === id)!;

describe('system map projection', () => {
  it('fits every selectable object of the current system inside the frame', () => {
    const view = minimapView(flying({ x: 0, y: 50_000 }), null, content);
    expect(view.systemName).toBe('Ilyr');
    expect(view.markers).toHaveLength(2 + 12 + 1);
    view.markers.forEach(item => {
      expect(item.x).toBeGreaterThan(0);
      expect(item.x).toBeLessThan(view.width);
      expect(item.y).toBeGreaterThan(0);
      expect(item.y).toBeLessThan(view.height);
    });
    expect(view.rails).toHaveLength(2);
  });

  it('keeps the main view orientation: world x to the right and world y downwards', () => {
    const view = minimapView(flying({ x: 0, y: 50_000 }), null, content);
    const exchange = marker(view, 's1-planet-station');
    expect(marker(view, 's1-outer-station').x).toBeGreaterThan(exchange.x);
    expect(marker(view, 's1-port').x).toBeLessThan(exchange.x);
    expect(view.star.y).toBeLessThan(exchange.y);
    expect(view.planet.y).toBeLessThan(exchange.y);
  });

  it('marks the selection and labels stations and the port but not rail stations', () => {
    const view = minimapView(flying({ x: 0, y: 50_000 }), 's1-port-rail-2', content);
    expect(marker(view, 's1-port-rail-2').selected).toBe(true);
    expect(view.markers.filter(item => item.selected)).toHaveLength(1);
    expect(marker(view, 's1-port-rail-2').labelAnchor).toBeNull();
    expect(marker(view, 's1-port').labelAnchor).toBe('start');
    expect(marker(view, 's1-planet-station').labelAnchor).toBe('middle');
    expect(marker(view, 's1-outer-station').labelAnchor).toBe('end');
    expect(marker(view, 's1-port-rail-2').name).toBe('Ilyr Port Line · station 3');
  });

  it('pins a ship beyond the mapped area to the frame and keeps its heading', () => {
    const inside = minimapView(flying({ x: 0, y: 50_000 }, 45), null, content);
    expect(inside.ship.offMap).toBe(false);
    expect(inside.ship.heading).toBe(45);
    const away = minimapView(flying({ x: 2_000_000, y: -900_000 }), null, content);
    expect(away.ship.offMap).toBe(true);
    expect(away.ship.x).toBeLessThan(away.width);
    expect(away.ship.y).toBeGreaterThan(0);
  });

  it('allows selection only outside the station, like the main view', () => {
    expect(minimapView(docked, null, content).interactive).toBe(false);
    expect(minimapView(flying({ x: 0, y: 50_000 }), null, content).interactive).toBe(true);
  });

  it('selects the nearest marker within reach, so crowded markers stay distinguishable', () => {
    const view = minimapView(flying({ x: 0, y: 50_000 }), null, content);
    const exchange = marker(view, 's1-planet-station');
    const railStart = marker(view, 's1-depot-rail-0');
    expect(minimapMarkerAt(view, exchange.x, exchange.y)).toBe('s1-planet-station');
    expect(minimapMarkerAt(view, railStart.x + 1, railStart.y)).toBe('s1-depot-rail-0');
    expect(minimapMarkerAt(view, exchange.x, exchange.y - 30)).toBeNull();
  });
});
