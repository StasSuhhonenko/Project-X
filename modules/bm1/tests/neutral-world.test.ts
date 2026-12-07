/** C1a authenticates original world/media, then exercises maintained construction. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { PixiSpatialConfigurationSchema } from '@engine/rendering/pixi/configuration';
import { IDLE_PLAYER_CONTROLS } from '@engine/simulation/commands/player-controls';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import { readLocalJson, requireLocal } from '../../../tests/fixtures/local-evidence';
import spatialData from '../public/game/spatial.json';
import { rules } from '../rules';
import { nonEncounterNpcs } from './population';
import { hasRecoveryEvidence } from './recovery-evidence';

const spatial = PixiSpatialConfigurationSchema.parse(spatialData);

const { recover, readShipFrame } = requireLocal('modules/bm1/tools/recover-bm1-neutral-world.cjs') ?? {};
const { streams } = requireLocal('modules/bm1/tools/inspect-bm1.cjs') ?? {};
const baseline = readLocalJson('analysis/bm1/EXCEPTIONAL_GLYPH_BASELINE.json');
const media = readLocalJson('analysis/bm1/media/manifest.json');
const staged = JSON.parse(readFileSync('modules/bm1/public/game/module.json', 'utf8'));
const module = createGameModule(staged, rules);

describe('C1a actual neutral world', () => {
  it.skipIf(!hasRecoveryEvidence)(
    'reproduces source/media joins and rejects changed or truncated selector bytes',
    () => {
      const recovered = recover();
      expect(recovered).toEqual(JSON.parse(readFileSync('analysis/bm1/NEUTRAL_WORLD_RECOVERY.json', 'utf8')));
      expect(recovered.frames.map((frame: { frame: number; mediaId: number }) => [frame.frame, frame.mediaId])).toEqual(
        [
          [7, 1],
          [75, 66],
          [76, 62],
          [84, 192],
          [86, 177],
          [87, 190],
        ]
      );
      const bytes: Buffer = streams.find((item: { name: string }) => item.name === 'Symbol 10').data;
      const selector = baseline.containers.find((item: { stream: string }) => item.stream === 'Symbol 10');
      const altered = Buffer.from(bytes);
      altered[1106] = altered[1106]! ^ 1;
      const expected = { mediaId: 1, matrix: [65536, 0, 0, 65536, -160, -260] };
      expect(() => readShipFrame(altered, 7, expected, selector, media)).toThrow('Changed ship selector');
      expect(() => readShipFrame(bytes.subarray(0, 1200), 7, expected, selector, media)).toThrow(
        'Changed ship selector'
      );
    }
  );

  it.each([
    ['neutral-entry', 5],
    ['neutral-humanoid', 0],
  ] as const)('constructs %s from the actual Swiss planet and complete six station set', (startId, deuranium) => {
    const store = createAppStore(module);
    store.getState().startGame(startId);
    const world = store.getState().world!;
    const player = selectPlayerEntity(world);
    expect(player).toMatchObject({
      definitionId: 7,
      location: { systemId: 6, position: { x: 0, y: 0 } },
      condition: { hull: 50, shields: 50, energy: 250 },
      armament: { weaponDefinitionId: 1 },
      inventory: { resources: { deuranium, antimatter: 6, latinum: 2500 } },
    });
    expect(module.definition.content.entityDefinitions.find(entity => entity.id === 7)).toMatchObject({
      startingWeaponIds: [1, null, null],
    });
    const system = module.definition.systems.find(system => system.id === 6)!;
    expect(system).toMatchObject({
      name: 'New Switzerland',
      governmentId: 12,
      mapPosition: { x: 22.85, y: 144.35, status: 'verified' },
      planet: { visualTypeId: 1, surfaceTypeId: 7, displayScalePercent: 100 },
      arrival: { status: 'provisional' },
    });
    expect(system.planet.placement.position.x).toBeCloseTo(-6.8);
    expect(system.planet.placement.position.y).toBeCloseTo(14.35);
    const stations = world.entities.filter(entity => entity.kind === 'station');
    expect(stations.map(station => station.definitionId)).toEqual([84, 86, 86, 75, 76, 87]);
    expect(stations.map(station => station.location.rotationDegrees)).toEqual([25, 0, 25, -15, 0, 0]);
    stations.forEach((station, index) => {
      expect(station.location.position.x).toBeCloseTo(
        system.planet.placement.position.x + system.stations[index]!.positionOffset.x
      );
      expect(station.location.position.y).toBeCloseTo(
        system.planet.placement.position.y + system.stations[index]!.positionOffset.y
      );
    });
    expect(nonEncounterNpcs(world)).toHaveLength(0);
    expect(spatial.visuals.entities.find(visual => visual.entityDefinitionId === 7)).toMatchObject({
      nativeSize: { width: 16, height: 26 },
      pivot: { x: 0.5, y: 0.5, status: 'verified' },
    });
    const resumed = createAppStore(module);
    resumed.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot())));
    [store, resumed].forEach(active =>
      Array.from({ length: 14 }).forEach(() => active.getState().advanceWorld(IDLE_PLAYER_CONTROLS))
    );
    expect(resumed.getState().world).toEqual(store.getState().world);
  });
});
