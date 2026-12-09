import { createHash } from 'node:crypto';
/** Integration tests for the reviewed recovery-to-runtime content boundary. */
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createContentCatalog } from '@engine/content/content-catalog';
import { createGameModule } from '@engine/content/game-module';
import { GameContentSchema } from '@engine/content/schemas/game-content';
import { PixiSpatialConfigurationSchema } from '@engine/rendering/pixi/configuration';
import { selectPlayerEntity, selectPlayerMovementState } from '@engine/simulation/model/world-state';
import { GameHudReadout } from '@engine/ui/game-hud-readout';
import { selectGameHudView } from '@engine/ui/game-hud-view';
import { readLocalJson, requireLocal } from '../../../tests/fixtures/local-evidence';
import { lifecycleMetadata } from '../features/population/lifecycle-content';
import spatialData from '../public/game/spatial.json';
import { rules } from '../rules';
import { isEncounterShip, nonEncounterNpcs } from './population';
import { hasRecoveryEvidence } from './recovery-evidence';

const earthEvidence = readLocalJson('analysis/bm1/c2e-composition-2026-10-29/composition-and-art.json');
type EarthPlacement = {
  placementId: string;
  name: string;
  definitionId: number;
  positionOffset: unknown;
  rotationDegrees: unknown;
  destinationSystemId: unknown;
};

const spatial = PixiSpatialConfigurationSchema.parse(spatialData);

const { encodeStillGifPng } = requireLocal('modules/bm1/tools/lib/gif-still.cjs') ?? {};

async function readModule(): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(path.join(process.cwd(), 'modules/bm1/public/game/module.json'), 'utf8'));
}

async function readStagedContent(): Promise<unknown> {
  return (await readModule()).content;
}

describe('staged BM1 base content', () => {
  it.skipIf(!hasRecoveryEvidence)(
    'preserves the provisional lossless GIF PNG while authenticating its replacement mapping',
    async () => {
      const source = await readFile(
        path.join(process.cwd(), 'flashtrek_sourcecode original/Broken Mirror/bm_bitmaps/humanstarbase.gif')
      );
      const outputPath = path.join(
        process.cwd(),
        'analysis/bm1/asset-layout-2026-11-03/human-starbase-provisional.png'
      );
      const output = await readFile(outputPath);
      const provenance = JSON.parse(
        await readFile(path.join(process.cwd(), 'modules/bm1/recovery/provenance.json'), 'utf8')
      );
      const mapping = provenance.assetMappings.find((entry: { role: string }) => entry.role === 'starting-station');
      expect(output.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
      expect(output.readUInt32BE(16)).toBe(141);
      expect(output.readUInt32BE(20)).toBe(141);
      expect(output).toEqual(encodeStillGifPng(source));
      expect(createHash('sha256').update(output).digest('hex')).toBe(
        mapping.supersededProvisionalMapping.mapping.runtimeSha256
      );
      expect(mapping.supersededProvisionalMapping.mapping.runtimePath).toBe('assets/human-starbase.png');
      expect(mapping.runtimePath).toBe('assets/stations/human-starbase.png');
      const active = await readFile(path.join(process.cwd(), 'modules/bm1/public/game', mapping.runtimePath));
      expect({ width: active.readUInt32BE(16), height: active.readUInt32BE(20) }).toEqual({ width: 196, height: 191 });
      expect(createHash('sha256').update(active).digest('hex')).toBe(
        earthEvidence.frames.find((frame: { frame: number }) => frame.frame === 70)!.sha256
      );
      await expect(
        access(path.join(process.cwd(), 'modules/bm1/public/game/assets/human-starbase.gif'))
      ).rejects.toThrow();
      await expect(
        access(path.join(process.cwd(), 'modules/bm1/public/game/assets/human-starbase.png'))
      ).rejects.toThrow();

      const wrongDimensions = Buffer.from(source);
      wrongDimensions.writeUInt16LE(140, 6);
      expect(() => encodeStillGifPng(wrongDimensions)).toThrow('reviewed full-frame geometry');
    }
  );
  it('creates Earth from the recovered instance and selected bitmap frame', async () => {
    const module = createGameModule(await readModule(), rules);
    const store = createAppStore(module);
    store.getState().startGame(module.definition.starts[0]!.id);
    const placement = module.definition.systems[0]!.planet.placement;
    expect(placement.status).toBe('authored');
    expect(placement.position.x).toBeCloseTo(-6.8);
    expect(placement.position.y).toBeCloseTo(14.35);
    expect(spatial.viewport.cameraAnchor).toEqual({ x: 298.6, y: 195.5 });
    expect(spatial.visuals.planets[0]).toMatchObject({
      nativeSize: { width: 245, height: 245 },
      pivot: { x: 124 / 245, y: 116 / 245, status: 'verified' },
    });
    expect(store.getState().world!.entities.find(entity => entity.kind === 'planet')).toMatchObject({
      id: 'entity-2',
      location: { systemId: 1, position: placement.position },
    });
    const station = store.getState().world!.entities.find(entity => entity.kind === 'station');
    expect(station).toMatchObject({
      id: 'entity-3',
      stationId: 'earth-stardock-alpha',
      definitionId: 70,
      location: { systemId: 1, rotationDegrees: 0 },
    });
    expect(station!.location.position.x).toBeCloseTo(593.2);
    expect(station!.location.position.y).toBeCloseTo(414.35);
    // Visit encounter ships are allocated after the 18 authored entities
    // (player, planet, 16 stations). No start authors an extra NPC.
    expect(store.getState().world!.nextEntitySequence).toBe(
      19 + store.getState().world!.entities.filter(isEncounterShip).length
    );
  });
  it.skipIf(!hasRecoveryEvidence)('validates every reviewed record and records excluded template slots', async () => {
    const content = GameContentSchema.parse(await readStagedContent());

    expect(content.entityDefinitions).toHaveLength(87);
    expect(content.weaponDefinitions).toHaveLength(47);
    const provenance = JSON.parse(
      await readFile(path.join(process.cwd(), 'modules/bm1/recovery/provenance.json'), 'utf8')
    );
    expect(provenance.excludedLegacyEntityIds).toEqual([67, 68, 69]);
    expect(provenance.excludedLegacyWeaponIds).toEqual([28, 29, 30, 38, 39, 44, 45, 49, 53, 54, 55, 57]);
    expect(provenance.unreviewedStructureFields.find((entry: { id: number }) => entry.id === 76).turn).toBe('x');
    expect(content.entityDefinitions.filter(definition => definition.category === 'ship')).toHaveLength(66);
    expect(content.entityDefinitions.filter(definition => definition.category === 'structure')).toHaveLength(21);
    expect(content.entityDefinitions.find(definition => definition.id === 6)).toMatchObject({
      category: 'ship',
      name: 'Saber Class',
      fuelEfficiency: 3,
    });
    expect(content.entityDefinitions.find(definition => definition.id === 76)).toMatchObject({
      category: 'structure',
      name: 'Bar',
      populationChangeBillions: -2,
    });
  });

  it('rejects ship fields on a structure definition', async () => {
    const candidate = (await readStagedContent()) as {
      entityDefinitions: Array<Record<string, unknown>>;
    };
    const structure = candidate.entityDefinitions.find(definition => definition.id === 70)!;
    structure.fuelEfficiency = 1;

    expect(GameContentSchema.safeParse(candidate).success).toBe(false);
  });

  it('rejects an unknown entity category', async () => {
    const candidate = (await readStagedContent()) as {
      entityDefinitions: Array<Record<string, unknown>>;
    };
    candidate.entityDefinitions[0]!.category = 'planet';

    expect(GameContentSchema.safeParse(candidate).success).toBe(false);
  });

  it('rejects duplicate weapon IDs', async () => {
    const candidate = (await readStagedContent()) as {
      weaponDefinitions: Array<{ id: number }>;
    };
    candidate.weaponDefinitions[1]!.id = candidate.weaponDefinitions[0]!.id;

    const result = GameContentSchema.safeParse(candidate);

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues.some(issue => issue.message === 'Weapon IDs must be unique.')).toBe(true);
  });

  it('returns frozen definition collections and category-specific lookups', async () => {
    const content = GameContentSchema.parse(await readStagedContent());
    const catalog = createContentCatalog(content);
    const entities = catalog.getEntityDefinitions();
    const weapons = catalog.getWeaponDefinitions();

    expect(Object.isFrozen(entities)).toBe(true);
    expect(Object.isFrozen(weapons)).toBe(true);
    expect(Object.isFrozen(entities[0])).toBe(true);
    expect(Object.isFrozen(entities[0]!.startingWeaponIds)).toBe(true);
    expect(Object.isFrozen(weapons[0])).toBe(true);
    expect(catalog.getShipDefinition(6)?.name).toBe('Saber Class');
    expect(catalog.getShipDefinition(70)).toBeUndefined();
    expect(catalog.getStructureDefinition(70)?.name).toBe('Human Starbase');
  });

  it('rejects an entity that refers to an excluded or unknown weapon', async () => {
    const candidate = (await readStagedContent()) as {
      entityDefinitions: Array<{ startingWeaponIds: Array<number | null> }>;
    };
    candidate.entityDefinitions[0]!.startingWeaponIds[0] = 9999;

    const result = GameContentSchema.safeParse(candidate);

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues.some(issue => issue.message === 'Unknown weapon ID 9999.')).toBe(true);
  });

  it('starts the recovered Earth Officer setup through the public store actions', async () => {
    const store = createAppStore(createGameModule(await readModule(), rules));

    store.getState().startGame('earth-officer');

    expect(store.getState().screen).toBe('game');
    expect(selectPlayerEntity(store.getState().world!)).toMatchObject({
      definitionId: 6,
      location: { systemId: 1 },
      condition: { hull: 30, shields: 50, energy: 100 },
      inventory: { resources: { latinum: 1500, deuranium: 0, antimatter: 5 } },
    });
    expect(Object.isFrozen(store.getState().world)).toBe(true);
    // The S9 slice's seeded Runabout is no longer shipped: Earth starts with
    // its recovered visit population only (tests author it explicitly).
    expect(nonEncounterNpcs(store.getState().world!)).toEqual([]);
    expect(Object.isFrozen(store.getState().world!.entities[0])).toBe(true);
    expect('setState' in store).toBe(false);
  });

  it('starts the recovered Vulcan selection with its own ship, planet, and station', async () => {
    const module = createGameModule(await readModule(), rules);
    const store = createAppStore(module);

    store.getState().startGame('vulcan-explorer');

    expect(module.definition.starts.map(start => start.id)).toEqual([
      'earth-officer',
      'vulcan-explorer',
      'neutral-entry',
      'neutral-humanoid',
      'klingon-warrior',
      'ferengi-merchant',
      'romulan-soldier',
      'cardassian-minion',
      'cardassian-gul',
      'dominion-soldier',
      'borg',
      'c2c-vulcan-acceptance',
    ]);
    expect(store.getState().screen).toBe('game');
    expect(selectPlayerEntity(store.getState().world!)).toMatchObject({
      definitionId: 25,
      location: { systemId: 12 },
      condition: { hull: 50, shields: 75, energy: 200 },
      inventory: { resources: { latinum: 1500, deuranium: 0, antimatter: 10 } },
    });
    expect(store.getState().world!.cameraZoom).toBe(1);
    // Vulcan shows the same named Page 1 planet instance as every system.
    const placement = module.definition.systems[1]!.planet.placement;
    expect(placement).toEqual(module.definition.systems[0]!.planet.placement);
    expect(placement.status).toBe('authored');
    expect(store.getState().world!.entities.find(entity => entity.kind === 'planet')).toMatchObject({
      id: 'entity-2',
      location: { systemId: 12, position: placement.position },
    });
    const station = store.getState().world!.entities.find(entity => entity.kind === 'station');
    expect(station).toMatchObject({ id: 'entity-3', stationId: 'vulcan-university', definitionId: 72 });
    // Stations keep their recovered offset from the planet: (+86, -157).
    expect(station!.location.position.x).toBeCloseTo(placement.position.x + 86);
    expect(station!.location.position.y).toBeCloseTo(placement.position.y - 157);
    // Visit encounter ships are allocated after the 7 authored entities.
    expect(store.getState().world!.nextEntitySequence).toBe(
      8 + store.getState().world!.entities.filter(isEncounterShip).length
    );
    Array.from({ length: 14 }).forEach(() =>
      store.getState().advanceWorld({
        accelerate: true,
        decelerate: false,
        turnLeft: false,
        turnRight: false,
      })
    );
    expect(selectPlayerMovementState(store.getState().world!).speedPerFrame).toBeLessThan(-25);
    expect(selectPlayerMovementState(store.getState().world!).energy).toBe(201);
    expect(store.getState().world!.tick).toBe(14);
  });

  it('publishes a source-worded power-failure notice through the world and HUD', async () => {
    const candidate = (await readModule()) as {
      content: { entityDefinitions: Array<{ id: number; fuelEfficiency?: number }> };
      starts: Array<{ id: string; player: { speedPerFrame: number; energy: number } }>;
    };
    // The authored Vulcan recharge exceeds warp drain. A zero-recharge fixture
    // reaches the source failure branch without changing production content.
    candidate.content.entityDefinitions.find(entity => entity.id === 25)!.fuelEfficiency = 0;
    const start = candidate.starts.find(entry => entry.id === 'vulcan-explorer')!;
    start.player.speedPerFrame = -30;
    start.player.energy = 0.25;
    const module = createGameModule(candidate, rules);
    const store = createAppStore(module);
    store.getState().startGame('vulcan-explorer');

    store.getState().advanceWorld({ accelerate: true, decelerate: false, turnLeft: false, turnRight: false });

    expect(selectPlayerMovementState(store.getState().world!)).toMatchObject({
      energy: 0,
      speedPerFrame: -1,
      notice: { sequence: 1, code: 'power-failure', message: 'Warning: Power Failure.' },
    });
    const state = store.getState();
    const html = renderToStaticMarkup(
      createElement(GameHudReadout, {
        definition: module.definition,
        view: selectGameHudView(state)!,
        onReturnToMenu: state.returnToMenu,
      })
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('Warning: Power Failure.');

    store.getState().advanceWorld({ accelerate: false, decelerate: false, turnLeft: false, turnRight: false });
    expect(selectPlayerMovementState(store.getState().world!).notice?.sequence).toBe(1);
    store.getState().startGame('vulcan-explorer');
    expect(selectPlayerMovementState(store.getState().world!).notice).toBeNull();
  });

  it.skipIf(!hasRecoveryEvidence)('stages reviewed system data and recovered map positions', async () => {
    const definition = createGameModule(await readModule(), rules).definition;

    expect(definition.governments).toEqual(
      expect.arrayContaining([
        { id: 1, name: 'Earth Empire' },
        { id: 2, name: 'Klingon Empire' },
        { id: 5, name: 'Vulcan Command' },
        { id: 3, name: 'Cardassian Order' },
        { id: 4, name: 'Bajoran' },
        { id: 6, name: 'Romulan Empire' },
        { id: 7, name: 'Ferengi Alliance' },
        { id: 12, name: 'Independent' },
        { id: 13, name: 'Dominion' },
        { id: 14, name: 'Borg' },
      ])
    );
    expect(definition.systems).toHaveLength(48);
    expect(definition.systems[0]).toMatchObject({
      id: 1,
      name: 'Earth',
      governmentId: 1,
      opposingGovernmentId: 2,
      initialStrength: 5700,
      initialPopulationBillions: 9,
      mapPosition: { x: -67.4, y: 79.85, status: 'verified' },
      planet: {
        visualTypeId: 4,
        surfaceTypeId: 2,
        hasNebula: false,
        hasAsteroids: false,
        offeredEntityDefinitionIds: [7, 34, 36, 9, 8, 4],
      },
    });
    expect(
      definition.systems[0]!.stations.map(
        ({ equipmentOffers, commodityMarketSlots, shipOffers, planOffers, ...station }) => station
      )
    ).toEqual(
      earthEvidence.placements.map((placement: EarthPlacement) => ({
        id: placement.placementId,
        name: placement.name,
        structureDefinitionId: placement.definitionId,
        positionOffset: placement.positionOffset,
        rotationDegrees: placement.rotationDegrees,
        destinationSystemId: placement.destinationSystemId,
      }))
    );
    expect(definition.systems[1]).toMatchObject({
      id: 12,
      name: 'Vulcan',
      governmentId: 5,
      opposingGovernmentId: null,
      initialStrength: 6000,
      initialPopulationBillions: 12,
      mapPosition: { x: -168.15, y: 138.6, status: 'verified' },
      planet: {
        offeredEntityDefinitionIds: [25, 26, 16, 20, 13, 59],
      },
      stations: [
        { id: 'vulcan-university', structureDefinitionId: 72 },
        { id: 'vulcan-56', structureDefinitionId: 74 },
        { id: 'vulcan-57', structureDefinitionId: 72 },
        { id: 'vulcan-58', structureDefinitionId: 84 },
        { id: 'vulcan-59', structureDefinitionId: 83 },
      ],
    });

    const provenance = JSON.parse(
      await readFile(path.join(process.cwd(), 'modules/bm1/recovery/provenance.json'), 'utf8')
    );
    const ordinaryIds = Array.from({ length: 52 }, (_, index) => index + 1).filter(
      id => ![33, 47, 51, 52].includes(id)
    );
    expect([...provenance.selectedSystemIds].sort((left, right) => left - right)).toEqual(ordinaryIds);
    expect([...provenance.selectedStationRecordNumbers].sort((left: number, right: number) => left - right)).toEqual(
      lifecycleMetadata.stations
        .filter(row => ordinaryIds.includes(row.homeSystemId))
        .map(row => row.sourceRecordNumber)
    );
    expect(provenance.excludedSelectedSystemStationRecordNumbers).toEqual([]);
  });

  it.skipIf(!hasRecoveryEvidence)('stages the selected scene assets with evidence-qualified pivots', async () => {
    // Building the module validates the staged scene before the spatial assertions.
    createGameModule(await readModule(), rules);

    expect(spatial.visuals.entities).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          entityDefinitionId: 6,
          nativeSize: { width: 43, height: 49 },
          scale: 46216 / 65536,
          pivot: { x: 14.65 / ((43 * 46216) / 65536), y: 17.3 / ((49 * 46216) / 65536), status: 'verified' },
        }),
        expect.objectContaining({ entityDefinitionId: 7, nativeSize: { width: 16, height: 26 } }),
        expect.objectContaining({
          entityDefinitionId: 70,
          nativeSize: { width: 196, height: 191 },
          pivot: { x: 97.5 / 196, y: 0.5, status: 'verified' },
        }),
        expect.objectContaining({ entityDefinitionId: 25, nativeSize: { width: 41, height: 57 } }),
        expect.objectContaining({ entityDefinitionId: 72, nativeSize: { width: 64, height: 63 } }),
      ])
    );
    expect(spatial.visuals.planets).toContainEqual(
      expect.objectContaining({
        visualTypeId: 4,
        nativeSize: { width: 245, height: 245 },
      })
    );
    expect(spatial.visuals.planets).toContainEqual(
      expect.objectContaining({
        visualTypeId: 9,
        nativeSize: { width: 207, height: 207 },
        pivot: { x: 103 / 207, y: 93 / 207, status: 'verified' },
      })
    );
    expect(spatial.visuals.weaponBeams).toContainEqual(
      expect.objectContaining({
        weaponDefinitionId: 1,
        image: 'assets/effects/weapons/type-x-phaser.png',
        nativeSize: { width: 225, height: 14 },
        logicalSize: { width: 101.93939208984375, height: 8.968536376953125 },
        pivot: { x: 0.02403388866436152, y: 0.49617906567624315, status: 'verified' },
        durationFrames: 8,
        impactScatterWorldUnits: 20,
      })
    );
    expect(spatial.visuals.weaponBeams.map(visual => visual.weaponDefinitionId)).toEqual([1, 2, 3, 4, 5]);
    expect(
      spatial.visuals.weaponBeams.slice(1).map(visual => ({
        layers: visual.frames!.map(frame => frame.layers.length),
        duration: visual.durationFrames,
      }))
    ).toEqual([
      { layers: [1, 1], duration: 8 },
      { layers: [2, 2], duration: 8 },
      { layers: [1, 1], duration: 8 },
      { layers: [3, 2], duration: 6 },
    ]);
    expect(
      spatial.visuals.entities
        .filter(visual => visual.pivot.status === 'provisional')
        .map(visual => visual.entityDefinitionId)
    ).toEqual([]);
    expect(
      spatial.visuals.entities
        .filter(visual => visual.pivot.status === 'verified')
        .map(visual => visual.entityDefinitionId)
        .sort((left, right) => left - right)
    ).toEqual([
      // Ships 1-66 (60-66 are conquest reward hulls) and stations 70-90; the rest lack recovered art.
      ...Array.from({ length: 66 }, (_, index) => index + 1).filter(id => ![23, 48, 49, 53].includes(id)),
      ...Array.from({ length: 21 }, (_, index) => index + 70).filter(id => ![82, 85].includes(id)),
    ]);
    expect(spatial.visuals.planets.every(visual => visual.pivot.status === 'verified')).toBe(true);

    const provenance = JSON.parse(
      await readFile(path.join(process.cwd(), 'modules/bm1/recovery/provenance.json'), 'utf8')
    );
    // Includes the seven conquest reward hulls (60-66).
    expect(provenance.assetMappings).toHaveLength(94);
    expect(
      provenance.assetMappings.find((mapping: { role: string }) => mapping.role === 'starting-station')
    ).toMatchObject({
      sourceFile: 'Media-354.png',
      nativeSize: { width: 196, height: 191 },
      supersededProvisionalMapping: {
        mapping: { sourceFile: 'humanstarbase.gif', nativeSize: { width: 141, height: 141 } },
      },
    });

    const stagedAsset = await readFile(
      path.join(process.cwd(), 'analysis/bm1/asset-layout-2026-11-03/human-starbase-provisional.png')
    );
    expect(createHash('sha256').update(stagedAsset).digest('hex')).toBe(
      provenance.assetMappings.find((mapping: { role: string }) => mapping.role === 'starting-station')
        .supersededProvisionalMapping.mapping.runtimeSha256
    );
    const earthAsset = await readFile(path.join(process.cwd(), 'modules/bm1/public/game/assets/planets/earth.png'));
    expect(createHash('sha256').update(earthAsset).digest('hex')).toBe(
      '8ea89bd86fe21dadbdeb4c1b0c74397fe07156dc85b906f50732f7052fd1aed3'
    );
    for (const role of ['vulcan-player', 'vulcan-planet', 'vulcan-station']) {
      const mapping = provenance.assetMappings.find((entry: { role: string }) => entry.role === role);
      const source = await readFile(path.join(process.cwd(), 'analysis/bm1/media', mapping.sourceFile));
      const staged = await readFile(path.join(process.cwd(), 'modules/bm1/public/game', mapping.runtimePath));
      expect(staged).toEqual(source);
      expect(createHash('sha256').update(staged).digest('hex')).toBe(mapping.sourceSha256);
    }
    const phaserMapping = provenance.assetMappings.find((entry: { role: string }) => entry.role === 'weapon-beam');
    const phaserSource = await readFile(
      path.join(process.cwd(), 'flashtrek_sourcecode original/Broken Mirror/bm_bitmaps/phaser.png')
    );
    const phaserAsset = await readFile(path.join(process.cwd(), 'modules/bm1/public/game', phaserMapping.runtimePath));
    expect(phaserAsset).toEqual(phaserSource);
    expect(createHash('sha256').update(phaserAsset).digest('hex')).toBe(phaserMapping.sourceSha256);
  });
});
