/** Ordinary visit encounters: source setstations/createship draw order
 * (Page-1-25841.as:356–481, setallied/setenemy :597–623). Scripted draws pin
 * every `random(n)` bound in source order; integrated cases use the real store. */
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { IDLE_PLAYER_CONTROLS as idle } from '@engine/simulation/commands/player-controls';
import type { VisitEncounterContext } from '@engine/simulation/contracts/encounter-rules';
import { planVisitEncounter } from '../features/population/encounter-rules';
import { lifecycleMetadata } from '../features/population/lifecycle-content';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { sourceStageToWorld } from '../world/source-geometry';
import { isEncounterShip } from './population';

const game = createGameModule(pack, rules);
const PLAYER = { x: 0, y: 0 };

function context(systemId: number, actorSlotCount = 18): VisitEncounterContext {
  const system = game.definition.systems.find(candidate => candidate.id === systemId)!;
  return Object.freeze({
    system,
    systems: game.definition.systems,
    governments: game.definition.governments,
    randomState: 0,
    population: system.initialPopulationBillions,
    actorSlotCount,
    playerPosition: PLAYER,
    cameraZoom: 1,
  });
}

/** Returns scripted values in order (0 once the script is exhausted) and records
 * every requested bound, rejecting values outside `[0, bound)`. */
function scripted(values: readonly number[]) {
  const queue = [...values];
  const bounds: number[] = [];
  const draw = (bound: number) => {
    bounds.push(bound);
    const value = queue.shift() ?? 0;
    if (value < 0 || value >= bound) throw new Error(`Scripted ${value} outside random(${bound}).`);
    return value;
  };
  return { draw, bounds };
}

const POSITION = [0, 0, 0, 0];
const STAGE_ORIGIN = sourceStageToWorld({ x: 0, y: 0 }, PLAYER, 1);

describe('Ordinary visit encounter rules', () => {
  it('derives spawn opportunities from population: min(pop*2+1, 20)', () => {
    [
      [1, 19], // Earth, population 9
      [12, 20], // Vulcan, population 12: capped
      [10, 1], // Gorn, population 0
    ].forEach(([systemId, opportunities]) => {
      const { draw, bounds } = scripted([]);
      expect(planVisitEncounter(context(systemId!), draw)).toEqual([]);
      // Every opportunity draws random(2); then the enemy-fleet random(5).
      expect(bounds).toEqual([...Array(opportunities).fill(2), 5]);
    });
  });

  it('builds an allied ship from the local roster with race prefix and slot target', () => {
    // Earth: opportunity, newtype 12 (allied), roster gov1 index 0, name 0, position, coin 1, slot 5.
    const { draw, bounds } = scripted([1, 12, 0, 0, ...POSITION, 1, 5]);
    const ships = planVisitEncounter(context(1), draw);
    expect(bounds.slice(0, 11)).toEqual([2, 20, 7, 219, 5000, 5000, 5000, 5000, 2, 18, 2]);
    expect(ships).toEqual([
      {
        definitionId: 33,
        governmentId: 1,
        name: `ISS ${lifecycleMetadata.names[0]}`,
        raceId: 2,
        position: STAGE_ORIGIN,
        rotationDegrees: 0,
        initialTarget: { kind: 'actor-slot', slot: 5 },
      },
    ]);
  });

  it('keeps the literal low-population pirate overwrite, including over traders 0–3', () => {
    // Gorn (population 0): newtype 1 → trader type random(14)+1, then pirate random(15)+1, race 8.
    const { draw, bounds } = scripted([1, 1, 0, 6]);
    const [ship] = planVisitEncounter(context(10), draw);
    expect(bounds.slice(0, 5)).toEqual([2, 20, 14, 15, 219]);
    expect(ship).toMatchObject({ definitionId: 7, governmentId: 15, raceId: 8, initialTarget: { kind: 'planet' } });
  });

  it('exempts only newtype 5/6 traders from the pirate overwrite', () => {
    const { draw, bounds } = scripted([1, 5, 2]);
    const [ship] = planVisitEncounter(context(10), draw);
    expect(bounds.slice(0, 4)).toEqual([2, 20, 15, 219]);
    expect(ship).toMatchObject({ definitionId: 3, governmentId: 12, raceId: 1 });
  });

  it('takes the random(23)+1 fallback for an absent government and normalises 0 to 12', () => {
    // Gorn has no government: setallied reads the "error" row (random(1) then random(23)+1),
    // and the pirate overwrite then applies because population < 2.
    const { draw, bounds } = scripted([1, 12, 0, 9, 3]);
    const [ship] = planVisitEncounter(context(10), draw);
    expect(bounds.slice(0, 6)).toEqual([2, 20, 1, 23, 15, 219]);
    expect(ship).toMatchObject({ definitionId: 4, governmentId: 15, raceId: 8 });
  });

  it('reuses the previous type for newtype 7–9 in a populated system, else creates nothing', () => {
    // First opportunity: newtype 8 with no previous ship → draws consumed, no actor.
    const lone = scripted([1, 8]);
    expect(planVisitEncounter(context(1), lone.draw)).toEqual([]);
    expect(lone.bounds.slice(0, 8)).toEqual([2, 20, 219, 5000, 5000, 5000, 5000, 2]);
    // Allied ship, then newtype 8 reuses its type and race with government 12.
    const pair = scripted([1, 12, 0, 0, ...POSITION, 0, 1, 8]);
    const ships = planVisitEncounter(context(1), pair.draw);
    expect(ships.map(ship => [ship.definitionId, ship.governmentId, ship.raceId])).toEqual([
      [33, 1, 2],
      [33, 12, 2],
    ]);
  });

  it('spawns an opposing fleet of random(10)+1 from the enemy roster', () => {
    // Earth: no ordinary ships (19 zero coins), fleet gate 1, fleet size 1 → 2 ships of government 2.
    const { draw, bounds } = scripted([...Array(19).fill(0), 1, 1, 0, 0, ...POSITION, 0, 4, 0, ...POSITION, 0]);
    const ships = planVisitEncounter(context(1), draw);
    expect(bounds.slice(19, 23)).toEqual([5, 10, 5, 219]);
    expect(ships.map(ship => [ship.definitionId, ship.governmentId, ship.raceId])).toEqual([
      [39, 2, 3],
      [43, 2, 3],
    ]);
    expect(ships[0]!.name.startsWith('IKC ')).toBe(true);
  });

  it('creates the Bajoran fleet ship 23 with the same draws as any other roster ship', () => {
    // Cardassia is opposed by government 4, whose roster is only ship 23.
    const { draw, bounds } = scripted([...Array(19).fill(0), 1, 0]);
    const ships = planVisitEncounter(context(50), draw);
    expect(ships.map(ship => [ship.definitionId, ship.governmentId, ship.raceId])).toEqual([[23, 4, 1]]);
    expect(bounds.slice(19)).toEqual([5, 10, 1, 219, 5000, 5000, 5000, 5000, 2]);
  });

  it('skips the enemy fleet without population or opposing government, after drawing random(5)', () => {
    const vulcan = scripted([...Array(20).fill(0), 1]);
    expect(planVisitEncounter(context(12), vulcan.draw)).toEqual([]);
    expect(vulcan.bounds.at(-1)).toBe(5);
  });
});

describe('Ordinary visit population', () => {
  function start() {
    const store = createAppStore(game);
    store.getState().startGame('earth-officer');
    return store;
  }

  it('populates a start with declared governments and distinct actor streams', () => {
    const world = start().getState().world!;
    const ships = world.entities.filter(isEncounterShip);
    expect(ships.length).toBeGreaterThan(0);
    const declared = new Set(game.definition.governments.map(government => government.id));
    expect(ships.every(ship => ship.kind === 'npc-ship' && declared.has(ship.governmentId))).toBe(true);
    const streams = world.entities.flatMap(entity => (entity.kind === 'npc-ship' ? [entity.randomState] : []));
    expect(new Set(streams).size).toBe(streams.length);
    expect(ships.every(ship => world.specialActorSlots.includes(ship.id))).toBe(true);
  });

  it('is deterministic per start and never rerolled by save/restore', () => {
    const first = start();
    expect(first.getState().world).toEqual(start().getState().world);
    const snapshot = first.getState().captureSaveSnapshot();
    first.getState().restoreSaveSnapshot(snapshot);
    expect(first.getState().captureSaveSnapshot()).toEqual(snapshot);
  });

  it('steers every NPC with its own stream and leaves the world stream to other features', () => {
    const store = start();
    const before = store.getState().world!;
    store.getState().advanceWorld(idle);
    const after = store.getState().world!;
    expect(after.randomState).toBe(before.randomState);
    const moved = after.entities.filter(
      entity =>
        entity.kind === 'npc-ship' &&
        before.entities.some(
          old => old.id === entity.id && old.kind === 'npc-ship' && old.randomState !== entity.randomState
        )
    );
    expect(moved.length).toBeGreaterThan(1);
  });

  it('regenerates the population on re-entry instead of restoring the previous visit', () => {
    // Enough antimatter for a round trip Earth → Vulcan → Earth.
    const fueled = structuredClone(pack);
    fueled.starts.find(entry => entry.id === 'earth-officer')!.player.resources.antimatter = 20;
    const store = createAppStore(createGameModule(fueled, rules));
    store.getState().startGame('earth-officer');
    const firstVisit = store
      .getState()
      .world!.entities.filter(isEncounterShip)
      .map(ship => ship.id);
    store.getState().selectDestination({ destinationSystemId: 12 });
    store.getState().finishTravel(store.getState().travelToSelectedDestination()!);
    store.getState().selectDestination({ destinationSystemId: 1 });
    store.getState().finishTravel(store.getState().travelToSelectedDestination()!);
    const secondVisit = store
      .getState()
      .world!.entities.filter(isEncounterShip)
      .map(ship => ship.id);
    expect(secondVisit.some(id => firstVisit.includes(id))).toBe(false);
  });
});
