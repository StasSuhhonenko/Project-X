import { describe, expect, it } from 'vitest';
import { enterChordPort } from '../features/chord-port/chord-port';
import { dock, undock } from '../features/docking/docking';
import { IDLE_CONTROLS, toggleCruise, type FlightControls } from '../features/flight/flight';
import { engageRail } from '../features/rails/rails';
import { captureSave, restoreSave } from '../features/saves/saves';
import { trade } from '../features/trade/trade';
import published from '../public/game/module.json';
import { advanceGame } from '../world/advance-game';
import { GameContentSchema } from '../world/content-schema';
import { createNewGame, type CommandResult, type GameState } from '../world/game-state';
import { headingTowards, railStationPosition } from '../world/geometry';

const content = GameContentSchema.parse(published);
const first = content.systems[0]!;
const second = content.systems[1]!;
const rail = first.rails[0]!;
const station = first.stations[0]!;
const success = (result: CommandResult): GameState => {
  if (!result.ok) throw new Error(result.message);
  return result.state;
};
const refusal = (result: CommandResult): string => {
  if (result.ok) throw new Error('Expected refusal');
  return result.message;
};
const flying = (): GameState => success(undock(createNewGame(content), content));
const tick = (state: GameState, count: number, controls: FlightControls = IDLE_CONTROLS): GameState =>
  Array.from({ length: count }).reduce<GameState>(current => advanceGame(current, controls, content), state);
const nearRail = (index = 0, direction: 1 | -1 = 1): GameState => {
  const state = flying();
  const position = railStationPosition(rail, index);
  return {
    ...state,
    ship: {
      ...state.ship,
      position: { x: position.x - direction * 1000, y: position.y },
      heading: direction === 1 ? 90 : 270,
    },
  };
};

describe('flight', () => {
  it('raises and clamps throttle, accelerates and moves without changing input', () => {
    const initial = flying();
    const snapshot = structuredClone(initial);
    const moved = tick(initial, 240, { ...IDLE_CONTROLS, throttle: 1 });
    expect(moved.ship.throttle).toBe(1);
    expect(moved.ship.speed).toBe(200);
    expect(moved.ship.position.x).toBeGreaterThan(initial.ship.position.x);
    const stopped = tick(moved, 240, { ...IDLE_CONTROLS, throttle: -1 });
    expect(stopped.ship.throttle).toBe(0);
    expect(stopped.ship.speed).toBe(0);
    expect(initial).toEqual(snapshot);
  });

  it('turns at the specified rate, wraps headings and lets keys override mouse steering', () => {
    const initial = { ...flying(), ship: { ...flying().ship, heading: 350 } };
    expect(tick(initial, 30, { ...IDLE_CONTROLS, turn: 1 }).ship.heading).toBeCloseTo(50);
    expect(tick(initial, 1, { ...IDLE_CONTROLS, turn: 1, targetHeading: 300 }).ship.heading).toBeCloseTo(352);
    expect(tick(initial, 20, { ...IDLE_CONTROLS, targetHeading: 10 }).ship.heading).toBe(10);
    expect(headingTowards({ x: 0, y: 0 }, { x: 0, y: -1 })).toBe(0);
    expect(headingTowards({ x: 0, y: 0 }, { x: -1, y: 0 })).toBe(270);
  });

  it('spins up cruise regardless of throttle and slows using cruise acceleration after toggling off', () => {
    const cruise = success(toggleCruise(flying()));
    const fast = tick(cruise, 150);
    expect(fast.ship.speed).toBeCloseTo(2000);
    expect(fast.ship.throttle).toBe(0);
    const throttled = tick(fast, 60, { ...IDLE_CONTROLS, throttle: 1, turn: -1 });
    expect(throttled.ship.throttle).toBeCloseTo(0.5);
    expect(throttled.ship.speed).toBe(2000);
    expect(throttled.ship.heading).toBeCloseTo(330);
    const slow = tick(success(toggleCruise(throttled)), 60);
    expect(slow.ship.speed).toBeCloseTo(1200);
    expect(tick(slow, 180).ship.speed).toBeCloseTo(100);
  });

  it('refuses cruise while docked, approaching, riding or in transit', () => {
    const states = [
      createNewGame(content),
      success(engageRail(nearRail(), rail.stationIds[0]!, content)),
      { ...flying(), travel: { mode: 'rail', railId: rail.id, direction: 1 } } as GameState,
      { ...flying(), travel: { mode: 'port-transit', portId: first.port.id, elapsedSeconds: 0 } } as GameState,
    ];
    states.forEach(state => expect(refusal(toggleCruise(state))).toContain('unavailable'));
  });
});

describe('rails', () => {
  it('reports absent selection, wrong object, range, station behind and no forward rail', () => {
    expect(refusal(engageRail(nearRail(), null, content))).toContain('Select');
    expect(refusal(engageRail(nearRail(), station.id, content))).toContain('rail station');
    expect(refusal(engageRail(flying(), rail.stationIds[0]!, content))).toContain('range');
    const behind = { ...nearRail(), ship: { ...nearRail().ship, heading: 270 } };
    expect(refusal(engageRail(behind, rail.stationIds[0]!, content))).toContain('behind');
    const outward = { ...nearRail(5), ship: { ...nearRail(5).ship, heading: 90 } };
    expect(refusal(engageRail(outward, rail.stationIds[5]!, content))).toContain('No rail direction');
  });

  it.each([1, -1] as const)('approaches for five seconds, rides to far end and catches in direction %s', direction => {
    const index = direction === 1 ? 0 : 5;
    const initial = nearRail(index, direction);
    const approach = success(engageRail(initial, rail.stationIds[index]!, content));
    const beforeLaunch = tick(approach, 299, { throttle: -1, turn: -1, targetHeading: 0 });
    expect(beforeLaunch.travel.mode).toBe('rail-approach');
    expect(beforeLaunch.ship.speed).toBeCloseTo(1000 / content.railLaunchSeconds);
    const launched = tick(beforeLaunch, 1);
    expect(launched.travel.mode).toBe('rail');
    expect(launched.ship.position).toEqual(railStationPosition(rail, index));
    expect(launched.ship.speed).toBe(content.ship.railSpeed);
    expect(tick(launched, 1799).travel.mode).toBe('rail');
    const caught = tick(launched, 1800, { throttle: -1, turn: 1, targetHeading: 0 });
    expect(caught.travel.mode).toBe('cruise');
    expect(caught.ship.speed).toBe(content.ship.cruiseSpeed);
    expect(caught.ship.position).toEqual(direction === 1 ? rail.end : rail.start);
    expect(caught.ship.heading).toBe(direction === 1 ? 90 : 270);
    expect(initial.travel.mode).toBe('manoeuvre');
  });

  it('launches at an intermediate station and always goes to the far end', () => {
    const launched = tick(success(engageRail(nearRail(2), rail.stationIds[2]!, content)), 300);
    const caught = tick(launched, 1080);
    expect(caught.ship.position).toEqual(rail.end);
    expect(caught.travel.mode).toBe('cruise');
  });
});

describe('docking, ports and trade', () => {
  it('enforces docking range and places undocked ships at the authored exit, stopped', () => {
    const initial = createNewGame(content);
    const outside = { ...flying(), ship: { ...flying().ship, position: { x: 5000, y: 50000 } } };
    expect(refusal(dock(outside, station.id, content))).toContain('range');
    expect(refusal(dock(flying(), null, content))).toContain('Select');
    const docked = success(dock(flying(), station.id, content));
    expect(docked.ship.speed).toBe(0);
    expect(docked.travel).toEqual(initial.travel);
    const exited = success(undock(docked, content));
    expect(exited.ship).toEqual({ ...station.exit, speed: 0, throttle: 0 });
    expect(exited.travel.mode).toBe('manoeuvre');
    expect(refusal(undock(exited, content))).toContain('already');
  });

  it('validates port range, then transits to the paired system and stopped exit', () => {
    expect(refusal(enterChordPort(flying(), first.port.id, content))).toContain('range');
    expect(refusal(enterChordPort(flying(), null, content))).toContain('Select');
    const nearby = { ...flying(), ship: { ...flying().ship, position: first.port.position, speed: 2000, throttle: 1 } };
    const transit = success(enterChordPort(nearby, first.port.id, content));
    expect(tick(transit, 119).systemId).toBe(first.id);
    const arrived = tick(transit, 120, { throttle: 1, turn: 1, targetHeading: 0 });
    expect(arrived.systemId).toBe(second.id);
    expect(arrived.travel.mode).toBe('manoeuvre');
    expect(arrived.ship).toEqual({ ...second.port.exit, speed: 0, throttle: 0 });
    expect(headingTowards(second.port.position, arrived.ship.position)).toBe(arrived.ship.heading);
  });

  it('trades unlimited station stock while enforcing credits, capacity and cargo', () => {
    const initial = createNewGame(content);
    const full = success(trade(initial, 'buy', 20, content));
    expect(full.credits).toBe(560);
    expect(full.cargo).toBe(20);
    expect(refusal(trade(full, 'buy', 1, content))).toContain('capacity');
    expect(refusal(trade({ ...initial, credits: 1 }, 'buy', 1, content))).toContain('credits');
    expect(refusal(trade(initial, 'sell', 1, content))).toContain('cargo');
    expect(refusal(trade(flying(), 'buy', 1, content))).toContain('Dock');
    expect(refusal(trade(initial, 'buy', 0.5, content))).toContain('whole');
    const sold = success(trade(full, 'sell', 20, content));
    expect(sold.cargo).toBe(0);
    expect(sold.credits).toBe(920);
    expect(success(trade(sold, 'buy', 20, content)).cargo).toBe(20);
    expect(initial.credits).toBe(1000);
  });

  it('makes the cross-system depot run the most profitable route', () => {
    const stations = content.systems.flatMap(system => system.stations);
    const routes = stations.flatMap(buy =>
      stations.map(sell => ({ buy: buy.id, sell: sell.id, profit: sell.sellPrice - buy.buyPrice }))
    );
    expect(routes.sort((a, b) => b.profit - a.profit)[0]).toEqual({
      buy: first.stations[1]!.id,
      sell: second.stations[1]!.id,
      profit: 35,
    });
  });

  it('flies the complete profitable run using authored content and commands', () => {
    const ride = (state: GameState, selectedId: string): GameState =>
      tick(success(engageRail(state, selectedId, content)), 2100);
    const leave = (state: GameState): GameState => tick(success(toggleCruise(success(undock(state, content)))), 360);
    let state = ride(leave(createNewGame(content)), first.rails[0]!.stationIds[0]!);
    state = success(dock(tick(state, 360), first.stations[1]!.id, content));
    state = success(trade(state, 'buy', 20, content));
    state = ride(leave(state), first.rails[0]!.stationIds[5]!);
    state = ride(tick(state, 720), first.rails[1]!.stationIds[0]!);
    state = tick(success(enterChordPort(tick(state, 360), first.port.id, content)), 120);
    state = ride(tick(success(toggleCruise(state)), 360), second.rails[1]!.stationIds[5]!);
    state = ride(tick(state, 720), second.rails[0]!.stationIds[0]!);
    state = success(dock(tick(state, 360), second.stations[1]!.id, content));
    state = success(trade(state, 'sell', 20, content));
    expect(state.systemId).toBe(second.id);
    expect(state.credits).toBe(1700);
    expect(state.cargo).toBe(0);
    expect(restoreSave(JSON.parse(JSON.stringify(captureSave(state, content))), content)).toEqual(state);
  });
});

describe('calendar and saves', () => {
  it.each(['docked', 'manoeuvre', 'cruise', 'rail-approach', 'rail', 'port-transit'] as const)(
    'advances the calendar at the %s rate',
    mode => {
      let state = createNewGame(content);
      if (mode === 'manoeuvre') state = flying();
      if (mode === 'cruise') state = success(toggleCruise(flying()));
      if (mode === 'rail-approach') state = success(engageRail(nearRail(), rail.stationIds[0]!, content));
      if (mode === 'rail') state = tick(success(engageRail(nearRail(), rail.stationIds[0]!, content)), 300);
      if (mode === 'port-transit')
        state = success(
          enterChordPort(
            { ...flying(), ship: { ...flying().ship, position: first.port.position } },
            first.port.id,
            content
          )
        );
      // A small epoch avoids losing subsecond increments to a far-future timestamp.
      state = { ...state, gameTimeSeconds: 0 };
      const rate =
        mode === 'rail'
          ? content.travelModes.rail.clockRate
          : mode === 'cruise'
            ? content.travelModes.cruise.clockRate
            : 1;
      expect(tick(state, 60).gameTimeSeconds).toBeCloseTo(rate, 8);
    }
  );

  it('round-trips a docked save through JSON and continues deterministically', () => {
    const docked = success(trade(createNewGame(content), 'buy', 3, content));
    const save = captureSave(docked, content);
    expect(save).toMatchObject({ moduleId: 'cosmos-outbound', moduleVersion: content.version, saveFormat: 1 });
    const restored = restoreSave(JSON.parse(JSON.stringify(save)), content);
    expect(restored).toEqual(docked);
    const undocked = success(undock(restored, content));
    expect(tick(undocked, 600)).toEqual(tick(success(undock(docked, content)), 600));
  });

  it('refuses to capture a game in flight', () => {
    expect(() => captureSave(flying(), content)).toThrow('docked');
  });

  it('rejects a save written by another module version', () => {
    const save = captureSave(createNewGame(content), content);
    expect(() => restoreSave(save, { ...content, version: '0.9.9' })).toThrow('version');
  });

  it.each(['foreign', 'format', 'malformed', 'system', 'station', 'rail', 'port', 'capacity', 'pose', 'moving'])(
    'rejects %s saves',
    fault => {
      const save: { moduleId: string; moduleVersion: string; saveFormat: number; state: GameState } = structuredClone(
        captureSave(createNewGame(content), content)
      );
      if (fault === 'foreign') save.moduleId = 'demo';
      if (fault === 'format') save.saveFormat = 2;
      if (fault === 'malformed') save.state = { ...save.state, credits: -1 };
      if (fault === 'system') save.state = { ...save.state, systemId: 'absent' };
      if (fault === 'station')
        save.state = { ...save.state, travel: { mode: 'docked', stationId: second.stations[0]!.id } };
      if (fault === 'rail')
        save.state = { ...save.state, travel: { mode: 'rail', railId: second.rails[0]!.id, direction: 1 } };
      if (fault === 'port')
        save.state = { ...save.state, travel: { mode: 'port-transit', portId: second.port.id, elapsedSeconds: 0 } };
      if (fault === 'capacity') save.state = { ...save.state, cargo: 21 };
      if (fault === 'pose') save.state = { ...save.state, ship: { ...save.state.ship, position: { x: 0, y: 0 } } };
      if (fault === 'moving')
        save.state = { ...save.state, ship: { ...save.state.ship, speed: content.ship.railSpeed } };
      expect(() => restoreSave(save, content)).toThrow();
    }
  );
});
