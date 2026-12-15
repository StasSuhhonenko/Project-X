/** Independent channel content verifies the optional capability without game-specific policy. */
import { describe, expect, it, vi } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules as demoRules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { setPowerAllocation } from '../../src/features/power/power';
import { createPowerAllocationIntent } from '../../src/features/power/power-intent';
import type { PowerRules } from '../../src/features/power/power-rules';
import { selectPowerAllocation } from '../../src/features/power/power-view';
import { SAVE_SCHEMA_VERSION } from '../../src/persistence/save-snapshot';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { replacePlayerVessel } from '../../src/simulation/features/vessel-replacement';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';

const power: PowerRules = {
  channels: [
    { id: 'sensor', initialPercent: 40 },
    { id: 'drive', initialPercent: 60 },
  ],
  allocate: (current, { channelId, percent }) => ({ ...current, [channelId]: percent }),
};
function setup(policy: PowerRules | undefined = power) {
  const game = createGameModule(demo, { ...demoRules, ...(policy ? { power: policy } : {}) });
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  return { game, store };
}
const intent = { channelId: 'sensor', percent: 75 };

describe('optional channel allocation', () => {
  it('initializes declared defaults and publishes a complete change once', () => {
    const { store } = setup();
    expect(selectPowerAllocation(store.getState().world)).toEqual({ sensor: 40, drive: 60 });
    const published = vi.fn();
    const stop = store.subscribe(published);
    expect(store.getState().setPowerAllocation(intent)).toBe(true);
    expect(selectPowerAllocation(store.getState().world)).toEqual({ sensor: 75, drive: 60 });
    expect(published).toHaveBeenCalledTimes(1);
    const unchanged = store.getState();
    expect(store.getState().setPowerAllocation(intent)).toBe(false);
    expect(store.getState()).toBe(unchanged);
    stop();
  });

  it('adds no world/save field or operation behavior to the shipped demo', () => {
    const demoStore = createAppStore(createGameModule(demo, demoRules));
    demoStore.getState().startGame('surveyor');
    expect(selectPowerAllocation(demoStore.getState().world)).toBeNull();
    expect(demoStore.getState().captureSaveSnapshot().world).not.toHaveProperty('powerAllocation');
    const before = demoStore.getState();
    expect(demoStore.getState().setPowerAllocation(intent)).toBe(false);
    expect(demoStore.getState()).toBe(before);
  });

  it.each([
    { channelId: 'foreign', percent: 10 },
    { channelId: 'sensor', percent: NaN },
    { channelId: 'sensor', percent: Infinity },
    { channelId: 'sensor', percent: 0.5 },
    { channelId: 'sensor', percent: 1_000_001 },
  ])('refuses invalid release %j without publication', input => {
    const { game, store } = setup();
    const before = store.getState().world!;
    expect(setPowerAllocation(before, game, input)).toBe(before);
  });

  it.each([
    { sensor: 101, drive: 60 },
    { sensor: -1, drive: 60 },
    { sensor: 1.5, drive: 60 },
    { sensor: 75 },
    { sensor: 75, drive: 60, foreign: 0 },
  ])('rejects invalid policy output %j atomically', result => {
    const { store } = setup({ ...power, allocate: () => result as Record<string, number> });
    const before = store.getState();
    expect(() => store.getState().setPowerAllocation(intent)).toThrow();
    expect(store.getState()).toBe(before);
  });

  it('validates declarations when activating a module', () => {
    [[], [{ id: 'drive', initialPercent: 101 }], [power.channels[0]!, power.channels[0]!]].forEach(channels => {
      expect(() => createGameModule(demo, { ...demoRules, power: { ...power, channels } })).toThrow();
    });
  });

  it('retains parsed channel declarations independently of mutable caller inputs', () => {
    const channels = power.channels.map(channel => ({ ...channel }));
    const input = { ...power, channels };
    const game = createGameModule(demo, { ...demoRules, power: input });
    channels[0]!.id = 'foreign';
    channels[0]!.initialPercent = 99;
    channels.push({ id: 'extra', initialPercent: 0 });
    input.channels = [];
    expect(game.rules.power!.channels).toEqual(power.channels);
    expect(game.rules.power!.channels).not.toBe(channels);
    const store = createAppStore(game);
    store.getState().startGame('surveyor');
    expect(store.getState().world!.powerAllocation).toEqual({ sensor: 40, drive: 60 });
    expect(store.getState().setPowerAllocation(intent)).toBe(true);
    const before = store.getState();
    expect(store.getState().setPowerAllocation({ channelId: 'foreign', percent: 30 })).toBe(false);
    expect(store.getState()).toBe(before);
    expect(store.getState().captureSaveSnapshot().world.powerAllocation).toEqual({ sensor: 75, drive: 60 });
  });

  it('rejects a JSON allocation with an own __proto__ key before it can be dropped', () => {
    const { store } = setup();
    const saved = store.getState().captureSaveSnapshot();
    const powerAllocation = JSON.parse('{"sensor":40,"drive":60,"__proto__":500}');
    const input = JSON.parse(JSON.stringify({ ...saved, world: { ...saved.world, powerAllocation } }));
    expect(Object.hasOwn(input.world.powerAllocation, '__proto__')).toBe(true);
    const before = store.getState();
    const publication = vi.fn();
    const stop = store.subscribe(publication);
    expect(() => store.getState().restoreSaveSnapshot(input)).toThrow(/__proto__/);
    expect(store.getState()).toBe(before);
    expect(publication).not.toHaveBeenCalled();
    stop();
  });

  it('round-trips allocation and rejects missing, foreign, malformed and old saves', () => {
    const { store } = setup();
    store.getState().setPowerAllocation(intent);
    const saved = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(saved)));
    expect(store.getState().world!.powerAllocation).toEqual({ sensor: 75, drive: 60 });
    const before = store.getState();
    const { powerAllocation: omitted, ...withoutAllocation } = saved.world;
    const invalid = [
      { ...saved, world: withoutAllocation },
      ...[{}, { sensor: 40, drive: 101 }, { sensor: 40, drive: 60, other: 0 }].map(powerAllocation => ({
        ...saved,
        world: { ...saved.world, powerAllocation },
      })),
      { ...saved, saveSchemaVersion: SAVE_SCHEMA_VERSION - 1 },
    ];
    invalid.forEach(input => {
      expect(() => store.getState().restoreSaveSnapshot(input)).toThrow();
      expect(store.getState()).toBe(before);
    });
    const demoStore = createAppStore(createGameModule(demo, demoRules));
    const plain = { ...saved, world: { ...saved.world, powerAllocation: omitted } };
    expect(() => demoStore.getState().restoreSaveSnapshot(plain)).toThrow(/capability/);
  });

  it('preserves allocation over travel, refuses pending commands and invalidates retained intents', () => {
    const { store } = setup();
    store.getState().setPowerAllocation(intent);
    const allocation = store.getState().world!.powerAllocation;
    const stale = createPowerAllocationIntent(store, store.getState().sessionRevision);
    store.getState().selectDestination({ destinationSystemId: 2 });
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(arrival).not.toBeNull();
    expect(arrival.powerAllocation).toEqual(allocation);
    expect(store.getState().setPowerAllocation({ channelId: 'sensor', percent: 20 })).toBe(false);
    store.getState().finishTravel(arrival);
    expect(stale({ channelId: 'sensor', percent: 20 })).toBe(false);
    const retained = createPowerAllocationIntent(store, store.getState().sessionRevision);
    store.getState().restoreSaveSnapshot(store.getState().captureSaveSnapshot());
    const restored = store.getState().world;
    expect(retained({ channelId: 'sensor', percent: 20 })).toBe(false);
    expect(store.getState().world).toBe(restored);
  });

  it('refreshes displayed controls after a station route recreates the same-system visit', () => {
    const authored = structuredClone(demo);
    authored.systems[0]!.stations[0]!.destinationSystemId = 1 as never;
    const game = createGameModule(authored, {
      ...demoRules,
      power,
      estimateTravel: context =>
        context.routeKind === 'local'
          ? { durationDays: 0, advanceDays: 0, fuelUnits: 0, fuelResourceId: 'fuel' }
          : demoRules.estimateTravel(context),
      localRoutes: {
        objects: [],
        stationStructureDefinitionIds: [2],
        updateAperture: ({ object }) => ({ aperturePercent: object.aperturePercent, opened: false }),
        resolveRelease: () => ({ kind: 'unavailable' }),
      },
    });
    const store = createAppStore(game);
    store.getState().startGame('surveyor');
    const sessionRevision = store.getState().sessionRevision;
    const before = store.getState().world!;
    const originPlanetEntityId = before.entities.find(entity => entity.kind === 'planet')!.id;
    const oldControl = createPowerAllocationIntent(store, sessionRevision);
    const arrival = store.getState().travelToSelectedDestination({
      kind: 'station-hail',
      sessionRevision,
      originSystemId: 1,
      originPlanetEntityId,
      stationEntityId: before.entities.find(entity => entity.kind === 'station')!.id,
    })!;
    expect(arrival).not.toBeNull();
    expect(selectPlayerEntity(arrival).location.systemId).toBe(1);
    expect(arrival.entities.find(entity => entity.kind === 'planet')!.id).not.toBe(originPlanetEntityId);
    store.getState().finishTravel(arrival);
    expect(store.getState().sessionRevision).toBe(sessionRevision);
    expect(oldControl(intent)).toBe(false);
    expect(store.getState().world).toBe(arrival);
    const displayedControl = createPowerAllocationIntent(store, sessionRevision);
    expect(displayedControl(intent)).toBe(true);
    expect(store.getState().world!.powerAllocation).toEqual({ sensor: 75, drive: 60 });
  });

  it('resets defaults on same-hull replacement, but not ordinary ticks', () => {
    const { game, store } = setup();
    store.getState().setPowerAllocation(intent);
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    const world = store.getState().world!;
    const player = selectPlayerEntity(world);
    const replaced = replacePlayerVessel(world, game, {
      vesselDefinitionId: player.definitionId,
      energy: player.condition.energy,
      motion: player.motion,
      rotationDegrees: player.location.rotationDegrees,
      resetCloak: false,
      refill: null,
    });
    expect(world.powerAllocation).toEqual({ sensor: 75, drive: 60 });
    expect(replaced.powerAllocation).toEqual({ sensor: 40, drive: 60 });
  });

  it('passes saved values to movement and shield rules', () => {
    const movement = vi.fn(demoRules.updatePlayerMovement);
    const recharge = vi.fn(({ shields }: { shields: number }) => shields);
    const game = createGameModule(demo, {
      ...demoRules,
      power,
      updatePlayerMovement: movement,
      rechargePlayerShields: recharge,
    });
    const store = createAppStore(game);
    store.getState().startGame('surveyor');
    store.getState().setPowerAllocation(intent);
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(movement.mock.calls[0]![1].powerAllocation).toEqual({ sensor: 75, drive: 60 });
    expect(recharge.mock.calls[0]![0]).toHaveProperty('powerAllocation', { sensor: 75, drive: 60 });
  });

  it('refuses a terminal-world operation', () => {
    const { game, store } = setup();
    const before = { ...store.getState().world!, status: 'player-destroyed' as const };
    expect(setPowerAllocation(before, game, intent)).toBe(before);
  });
});
