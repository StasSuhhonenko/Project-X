/** Neutral capability validation happens before construction of any live store. */
import { describe, expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { GameModuleSchema } from '../../src/content/schemas/game-module';

describe('lifecycle module boundary', () => {
  it('accepts an authored lifecycle station in a system without a government', () => {
    const example = structuredClone(GameModuleSchema.parse(demo));
    const home = example.systems.find(system => system.id === example.lifecycle!.stationRecords[0]!.homeSystemId)!;
    const unowned = {
      ...example,
      systems: example.systems.map(system => (system === home ? { ...system, governmentId: null } : system)),
    };
    expect(GameModuleSchema.safeParse(unowned).success).toBe(true);
  });
  it('declares offscreen standing without creating spatial destinations or mutable strength', () => {
    const parsed = GameModuleSchema.parse(demo);
    expect(parsed.lifecycle!.standingSystemIds).toEqual([3, 41, 82]);
    expect(parsed.systems.some(system => system.id === 41 || system.id === 82)).toBe(false);
    const game = createGameModule(demo, rules);
    const store = createAppStore(game);
    store.getState().startGame('lifecycle-survey');
    const before = store.getState().world;
    expect(() => store.getState().selectDestination({ destinationSystemId: 41 })).toThrow();
    expect(store.getState().world).toBe(before);
    const foreignStrength = structuredClone(demo);
    foreignStrength.lifecycle.strengthSystemIds.push(41);
    expect(GameModuleSchema.safeParse(foreignStrength).success).toBe(false);
  });
  it('rejects dangling identities, incomplete slot rosters and duplicate mutation capability', () => {
    const edits = [
      (copy: typeof demo) => {
        copy.lifecycle.stationRecords[0]!.homeSystemId = 999;
      },
      (copy: typeof demo) => {
        copy.lifecycle.stationRecords[0]!.stationPlacementId = 'missing';
      },
      (copy: typeof demo) => {
        copy.lifecycle.stationRecords[0]!.structureDefinitionId = 1;
      },
      (copy: typeof demo) => {
        copy.lifecycle.mutableStationRecordIds.push('unavailable');
      },
      (copy: typeof demo) => {
        copy.lifecycle.mutableStationRecordIds.push('array-record');
      },
      (copy: typeof demo) => {
        copy.lifecycle.stationRecords.pop();
      },
      (copy: typeof demo) => {
        copy.lifecycle.stationRecords[0]!.initialStrength = 100;
      },
      (copy: typeof demo) => {
        copy.lifecycle.maximumSpawnsPerDeath = 17;
      },
      (copy: typeof demo) => {
        Object.assign(copy.lifecycle, { spawnShipDefinitionIds: [999] });
      },
    ];
    edits.forEach(edit => {
      const copy = structuredClone(demo);
      edit(copy);
      expect(GameModuleSchema.safeParse(copy).success).toBe(false);
    });
  });

  it('requires exactly the consumed standing defaults for every authored start', () => {
    const missing = structuredClone(demo);
    missing.starts[0]!.systemStandingDefaults = [];
    expect(GameModuleSchema.safeParse(missing).success).toBe(false);
    const duplicate = structuredClone(demo);
    duplicate.starts[0]!.systemStandingDefaults.push({ systemId: 3, value: 0 });
    expect(GameModuleSchema.safeParse(duplicate).success).toBe(false);
    const unavailable = structuredClone(demo);
    unavailable.starts[0]!.systemStandingDefaults[0]!.systemId = 999;
    expect(GameModuleSchema.safeParse(unavailable).success).toBe(false);
    const parsed = GameModuleSchema.parse(demo);
    expect(Object.isFrozen(parsed.lifecycle!.stationRecords[0])).toBe(true);
    expect(Object.isFrozen(parsed.starts[0]!.systemStandingDefaults![0])).toBe(true);
  });

  it('rejects declared lifecycle content without its executable policy at bootstrap', () => {
    const withoutDamage = { ...rules };
    delete withoutDamage.resolveStationHit;
    expect(() => createGameModule(demo, withoutDamage)).toThrow('lifecycle capabilities');
    const withoutEffects = { ...rules };
    delete withoutEffects.resolveLifecycleHit;
    expect(() => createGameModule(demo, withoutEffects)).toThrow('lifecycle capabilities');
    const spawning = structuredClone(demo);
    Object.assign(spawning.lifecycle, { spawnShipDefinitionIds: [3] });
    spawning.lifecycle.maximumSpawnsPerDeath = 1;
    const withoutGeneratedValidation = { ...rules };
    delete withoutGeneratedValidation.validateGeneratedActor;
    expect(() => createGameModule(spawning, withoutGeneratedValidation)).toThrow('validated rules');
  });
});
