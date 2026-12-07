/** Independent command-level acceptance against unchanged authored station stats. */
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { destroyThroughCommands } from './c2d-acceptance-pilot';
import { withCombatPilot } from './combat-pilot';
import { isolatePlayerCombat } from './isolated-player-combat';
import { nonEncounterNpcs, withoutEncounterShips } from './population';

// C10b's extra player-only hull is retained. C10d isolates autonomous combat
// so every allocation still counts a command-owned replacement, not a torpedo.
const pilotPack = withCombatPilot(pack);
const game = createGameModule(pilotPack, isolatePlayerCombat(rules));
const expectedStrengths = (vulcanValue: number) =>
  game.definition.lifecycle!.strengthSystemIds.map(systemId => ({
    systemId,
    value:
      systemId === 12 ? vulcanValue : game.definition.systems.find(system => system.id === systemId)!.initialStrength,
  }));
const create = () => {
  const store = createAppStore(game);
  store.getState().startGame('c2c-vulcan-acceptance');
  return store;
};

describe('C2d all-five actual command acceptance', () => {
  it('pays769 ordinary shots, generates eleven final responders, preserves active state and reconstructs stationless entry', () => {
    const store = create();
    const stations = store.getState().world!.entities.filter(entity => entity.kind === 'station');
    expect(stations.map(entity => entity.combat!.strength)).toEqual([400, 500, 400, 300, 700]);
    stations.forEach((station, index) => {
      const sequence = store.getState().world!.nextEntitySequence;
      destroyThroughCommands(store, game, station.id);
      expect(store.getState().world!.nextEntitySequence - sequence).toBe(index === 4 ? 11 : 1);
      expect(store.getState().world!.lifecycle.systemStrength).toEqual(expectedStrengths(index === 4 ? 5980 : 6000));
    });
    const active = store.getState().world!;
    expect(selectPlayerEntity(active).armament.shotSequence).toBe(769);
    expect(withoutEncounterShips(active)).toHaveLength(17);
    expect(nonEncounterNpcs(active)).toHaveLength(15);
    expect(active.lifecycle.stationSpawnSlots).toEqual([null, null, null, null, null, null]);
    expect(selectPlayerEntity(active).feedback.communication).toMatchObject({ sequence: 1 });
    const saved = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(saved)));
    // Death events are transient presentation: a restore never replays them.
    expect(store.getState().world).toEqual({ ...active, actorDeathEvents: [] });
    // Choose a newly arrived close responder. Earlier passive actors may have
    // flown far away during the769-shot campaign; no teleport is permitted.
    const defender = nonEncounterNpcs(active).at(-1)!;
    const size = game.catalog.getShipDefinition(defender.definitionId)!.sizeClass;
    destroyThroughCommands(store, game, defender.id);
    const afterDefender = store.getState().world!;
    expect(afterDefender.entities.some(entity => entity.id === defender.id)).toBe(false);
    expect(nonEncounterNpcs(afterDefender)).toHaveLength(15);
    expect(afterDefender.lifecycle.systemStrength).toEqual(expectedStrengths(5980 - size * 10));
    expect(afterDefender.nextEntitySequence).toBe(active.nextEntitySequence + 1);
    expect(selectPlayerEntity(afterDefender).feedback.communication).toEqual(
      selectPlayerEntity(active).feedback.communication
    );
    store.getState().restoreSaveSnapshot(saved);
    store.getState().selectDestination({ destinationSystemId: 1 });
    const departure = store.getState().world!;
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(arrival).not.toBeNull();
    store.getState().rollbackFailedTravel(arrival);
    expect(store.getState().world).toBe(departure);
    const retry = store.getState().travelToSelectedDestination()!;
    expect(retry).toEqual(arrival);
    store.getState().finishTravel(retry);
    store.getState().restoreSaveSnapshot(store.getState().captureSaveSnapshot());
    store.getState().selectDestination({ destinationSystemId: 12 });
    const revisit = store.getState().travelToSelectedDestination()!;
    store.getState().finishTravel(revisit);
    expect(withoutEncounterShips(revisit)).toHaveLength(2);
    expect(revisit.lifecycle.stationSpawnSlots).toEqual([null]);
    expect(revisit.lifecycle.systemStrength).toEqual(active.lifecycle.systemStrength);
    expect(revisit.lifecycle.stationMembershipOverrides).toHaveLength(5);
    store.getState().restoreSaveSnapshot(saved);
    expect(store.getState().world).toEqual({ ...active, actorDeathEvents: [] });
    // C10b: the same 769-shot public-command campaign includes NPC decisions/fire.
  }, 120000);

  it('rejects malformed strength/report and old or foreign contracts without publication', () => {
    const store = create();
    const valid = store.getState().captureSaveSnapshot();
    const corruptions = [
      (save: any) => {
        save.saveSchemaVersion = 3;
      },
      (save: any) => {
        save.module.id = 'foreign';
      },
      (save: any) => {
        save.module.version = '0.15.0';
      },
      (save: any) => {
        save.module.version = '0.16.1';
      },
      (save: any) => {
        save.module.schemaVersion = 10;
      },
      (save: any) => {
        save.module.rulesApiVersion = 11;
      },
      (save: any) => {
        delete save.world.lifecycle.systemStrength;
      },
      (save: any) => {
        save.world.lifecycle.systemStrength = [];
      },
      (save: any) => {
        save.world.lifecycle.systemStrength.push({ systemId: 12, value: 5 });
      },
      (save: any) => {
        save.world.lifecycle.systemStrength[0].systemId = 47;
      },
      (save: any) => {
        // Production can raise strength above its starting value, but strength must remain finite.
        save.world.lifecycle.systemStrength.find((entry: any) => entry.systemId === 12).value = Infinity;
      },
      (save: any) => {
        save.world.entities.find((entity: any) => entity.kind === 'player-ship').feedback.communication = {
          sequence: 0,
          code: 'bad',
          message: '',
        };
      },
    ];
    const before = store.getState().world;
    let publications = 0;
    const unsubscribe = store.subscribe(() => {
      publications += 1;
    });
    corruptions.forEach(corrupt => {
      const invalid = structuredClone(valid);
      corrupt(invalid);
      expect(() => store.getState().restoreSaveSnapshot(invalid)).toThrow();
      expect(store.getState().world).toBe(before);
    });
    unsubscribe();
    expect(publications).toBe(0);
  });

  it('rejects the eleventh spawn atomically after ten valid candidates and source draws', () => {
    const faulty = {
      ...rules,
      resolveLifecycleHit: (context: Parameters<NonNullable<typeof rules.resolveLifecycleHit>>[0]) => {
        const result = rules.resolveLifecycleHit!(context)!;
        if (result.spawns.length !== 11) return result;
        return {
          ...result,
          spawns: result.spawns.map((spawn, index) => (index === 10 ? { ...spawn, definitionId: 999999 } : spawn)),
        };
      },
    };
    const faultyGame = createGameModule(pilotPack, faulty);
    const store = createAppStore(faultyGame);
    store.getState().startGame('c2c-vulcan-acceptance');
    const stations = store.getState().world!.entities.filter(entity => entity.kind === 'station');
    stations.slice(0, 4).forEach(station => destroyThroughCommands(store, faultyGame, station.id));
    destroyThroughCommands(store, faultyGame, stations[4]!.id, true);
    const idle = { accelerate: false, decelerate: true, turnLeft: false, turnRight: false };
    const cooldown = selectPlayerEntity(store.getState().world!).armament.cooldownRemainingFrames;
    Array.from({ length: Math.ceil(cooldown) + 30 }).forEach(() => store.getState().advanceWorld(idle));
    const before = store.getState().world!;
    let publications = 0;
    const unsubscribe = store.subscribe(() => {
      publications += 1;
    });
    expect(() => store.getState().advanceWorld({ ...idle, firePrimary: true })).toThrow();
    unsubscribe();
    expect(store.getState().world).toBe(before);
    expect(publications).toBe(0);
    expect(selectPlayerEntity(before).armament.shotSequence).toBe(768);
    expect(nonEncounterNpcs(before)).toHaveLength(4);
    expect(before.lifecycle.systemStrength).toEqual(expectedStrengths(6000));
    expect(selectPlayerEntity(before).feedback.communication).toBeNull();
    // C10b: identical bounded campaign, now with source NPC decision work.
  }, 120000);
});
