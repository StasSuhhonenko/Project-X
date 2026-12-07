import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
/** Publication moves preserve artwork bytes and all non-path gameplay content. */
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PixiSpatialConfigurationSchema } from '@engine/rendering/pixi/configuration';
import { readLocalJson, requireLocal } from '../../../tests/fixtures/local-evidence';
import staged from '../public/game/module.json';
import spatialData from '../public/game/spatial.json';
import paths from '../runtime-asset-paths.json';
import { RuntimeAssetPathsSchema, runtimeAssetUrl } from '../shell/artwork/runtime-assets';
import { hasRecoveryEvidence, type HashedFile } from './recovery-evidence';

const originalFiles = readLocalJson('analysis/bm1/asset-layout-2026-11-03/before-files.json');
const before = readLocalJson('analysis/bm1/asset-layout-2026-11-03/before-module.json');
const provenance = readLocalJson('modules/bm1/recovery/provenance.json');
const commerceProvenance = readLocalJson('modules/bm1/recovery/ui/commerce-provenance.json');
const contactProvenance = readLocalJson('modules/bm1/recovery/ui/contact-provenance.json');
const equipmentProvenance = readLocalJson('modules/bm1/recovery/ui/equipment-provenance.json');
const fleetManagementProvenance = readLocalJson('modules/bm1/recovery/ui/fleet-management-provenance.json');
const mapProvenance = readLocalJson('modules/bm1/recovery/ui/map-provenance.json');
const missionProvenance = readLocalJson('modules/bm1/recovery/ui/mission-provenance.json');
const boardingAudioProvenance = readLocalJson('modules/bm1/recovery/ui/boarding-audio-provenance.json');
const cheatProvenance = readLocalJson('modules/bm1/recovery/ui/cheat-provenance.json');
const constructionProvenance = readLocalJson('modules/bm1/recovery/ui/construction-provenance.json');
const constructionAnimationProvenance = readLocalJson(
  'modules/bm1/recovery/ui/construction-site-animation-provenance.json'
);
const shipyardProvenance = readLocalJson('modules/bm1/recovery/ui/shipyard-provenance.json');
const hudProvenance = readLocalJson('modules/bm1/recovery/ui/hud-provenance.json');
const terminalProvenance = readLocalJson('modules/bm1/recovery/ui/terminal-provenance.json');

const spatial = PixiSpatialConfigurationSchema.parse(spatialData);

const { planAssetLayout } = requireLocal('modules/bm1/recovery/stage-asset-layout.cjs') ?? {};
const root = path.resolve('modules/bm1/public/game');
/** Victory reward hulls staged after the historical layout snapshot. */
const REWARD_HULL_IDS = [60, 61, 62, 63, 64, 65, 66];
const hash = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

describe('descriptive publication layout', () => {
  it.skipIf(!hasRecoveryEvidence)('preserves every published image/audio byte and contains no unindexed assets', () => {
    const originals = new Map(originalFiles.map((file: HashedFile) => [file.file, file.sha256]));
    // C9 adds the authenticated original beam cue without changing old media.
    originals.set('assets/transport-beam.mp3', boardingAudioProvenance.sha256);
    // C17a adds only the authenticated type27 submit bitmap derivative.
    cheatProvenance.files.forEach((file: HashedFile) => originals.set(`assets/cheat/${file.file}`, file.sha256));
    // Hull-neutral death ink replaces the per-hull poses; the hull flight sprite
    // is painted beneath it at runtime. Page/control bytes are unchanged.
    terminalProvenance.files.forEach((file: HashedFile) => originals.set(`assets/terminal/${file.file}`, file.sha256));
    // Ship control panels gain their compiled-order black backings, circles and
    // live power covers; authenticated by the HUD provenance and
    // tools/hud-panel-composition.test.cjs against the compiled reference.
    hudProvenance.files.forEach((file: HashedFile) => originals.set(`assets/hud/${file.file}`, file.sha256));
    commerceProvenance.files.forEach((file: HashedFile) => originals.set(`assets/commerce/${file.file}`, file.sha256));
    // Reviewed artwork corrections supersede the historical move-only snapshot;
    // retain that snapshot and authenticate the current source-derived bytes.
    contactProvenance.files.forEach((file: HashedFile) => originals.set(`assets/contact/${file.file}`, file.sha256));
    // C8 adds authenticated type17 panel and selector104; preserve exact hashes.
    missionProvenance.files.forEach((file: HashedFile) => originals.set(`assets/contact/${file.file}`, file.sha256));
    // C11 adds both source Symbol311 fleet blip frames to the reviewed map set.
    mapProvenance.files.forEach((file: HashedFile) => originals.set(`assets/map/${file.file}`, file.sha256));
    // C13 adds the UI-22 builder, plan selectors 70-100 and the Media247 site bitmap.
    constructionProvenance.files
      .filter((file: HashedFile) => file.file.startsWith('construction-assets/'))
      .forEach((file: HashedFile) =>
        originals.set(`assets/construction/${file.file.slice('construction-assets/'.length)}`, file.sha256)
      );
    constructionAnimationProvenance.files.forEach((file: HashedFile) =>
      originals.set(`assets/construction/${file.file}`, file.sha256)
    );
    // C13c adds the reviewed type-25 backdrop, action icons and shape-762 divider.
    fleetManagementProvenance.files.forEach((file: HashedFile) =>
      originals.set(`assets/fleet-management/${file.file}`, file.sha256)
    );
    equipmentProvenance.files.forEach((file: HashedFile) =>
      originals.set(`assets/equipment/${file.file}`, file.sha256)
    );
    shipyardProvenance.files.forEach((file: HashedFile) => originals.set(`assets/shipyard/${file.file}`, file.sha256));
    Object.entries(provenance.weaponFamilies.images).forEach(([file, sha]) => originals.set(`assets/${file}`, sha));
    Object.entries(provenance.beamFamilies.images).forEach(([file, sha]) => originals.set(file, sha));
    provenance.specialEffects.images.forEach(({ file, sha256 }: HashedFile) => originals.set(`assets/${file}`, sha256));
    // Shields: the one Symbol151 replacement frame (type50 keldon) is original Media bytes.
    provenance.shieldFlash.replacements.forEach(({ frame, sha256 }: { frame: number; sha256: string }) =>
      originals.set(`assets/shield-flash-${frame}.png`, sha256)
    );
    // Conquest victory adds the original Symbol 10 bitmaps of reward hulls 60-66.
    REWARD_HULL_IDS.forEach(id =>
      originals.set(
        `assets/ordinary-entity-${id}.png`,
        provenance.assetMappings.find(
          (mapping: { role: string; entityDefinitionId?: number }) =>
            mapping.role === 'ordinary-entity' && mapping.entityDefinitionId === id
        ).sourceSha256
      )
    );
    Object.entries(paths).forEach(([source, target]) =>
      expect(hash(path.join(root, target))).toBe(originals.get(source))
    );
    const files = readdirSync(path.join(root, 'assets'), { recursive: true, withFileTypes: true })
      .filter(file => file.isFile())
      .map(file => path.relative(root, path.join(file.parentPath, file.name)).replaceAll('\\', '/'))
      .sort();
    expect(files).toEqual(Object.values(paths).sort());
    expect(files.every(file => /^assets\/(ships|stations|planets|backgrounds|ui|effects|audio)\//.test(file))).toBe(
      true
    );
  });
  it.skipIf(!hasRecoveryEvidence)('retains authored definitions and layout while content versions may advance', () => {
    const mapping: Readonly<Record<string, string>> = paths;
    const remap = (value: unknown): unknown => {
      if (typeof value === 'string') return mapping[value] ?? value;
      if (Array.isArray(value)) return value.map(remap);
      if (value && typeof value === 'object')
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, remap(item)]));
      return value;
    };
    const {
      version: currentVersion,
      schemaVersion: currentSchema,
      equipment,
      commerce,
      progression,
      systems,
      combatGeometry,
      gameplayZoomLevels,
      ...current
    } = staged;
    // Later view-only additions (projectiles, specials, cloak, shield flash, damage mask,
    // NPC warp-out) keep their own suites.
    // C13 adds the pending construction-site visual; 2026-11-27 the recovered selecttool marker.
    const {
      weaponProjectiles,
      specialEffects,
      cloak,
      shieldFlash,
      damageMask,
      departure,
      destruction,
      constructionSite,
      selectionMarker,
      ...originalVisuals
    } = spatial.visuals;
    const { version: oldVersion, ...old } = remap(before) as typeof staged;
    expect({
      ...current,
      // C10c widens strength/replacement declarations without changing art or
      // historical C2 station content. Its policy suite pins the new values.
      lifecycle: {
        ...current.lifecycle,
        strengthSystemIds: old.lifecycle.strengthSystemIds,
        spawnShipDefinitionIds: old.lifecycle.spawnShipDefinitionIds,
      },
      // C10a (15), C11 (16, the player) and C15b (17-44, emergent governments)
      // add declarations only; retain the historical layout evidence.
      governments: current.governments.filter(government => government.id < 15),
      // 2026-11-14 removed the slice's seeded Earth Runabout and moved the
      // C2c acceptance start with Vulcan's recovered planet; the historical
      // layout evidence keeps the superseded values.
      starts: current.starts.map(start => {
        const historical = old.starts.find(candidate => candidate.id === start.id)!;
        if (start.id === 'earth-officer')
          return { ...start, npcSpawn: (historical as { npcSpawn?: unknown }).npcSpawn };
        if (start.id !== 'c2c-vulcan-acceptance') return start;
        return { ...start, player: { ...start.player, position: historical.player.position } };
      }),
      starField: spatial.starField,
      viewport: { ...spatial.viewport, zoom: { ...spatial.viewport.zoom, levels: gameplayZoomLevels } },
      systems: systems.map(system => ({
        ...system,
        // Vulcan's provisional slice planet origin was superseded 2026-11-14.
        planet:
          system.id === 12
            ? { ...system.planet, placement: old.systems.find(item => item.id === 12)!.planet.placement }
            : system.planet,
        stations: system.stations.map(
          ({ equipmentOffers, commodityMarketSlots, shipOffers, planOffers, ...station }) => station
        ),
      })),
      schemaVersion: before.schemaVersion,
      visuals: {
        ...originalVisuals,
        entities: originalVisuals.entities.filter(visual => !REWARD_HULL_IDS.includes(visual.entityDefinitionId)),
        weaponBeams: originalVisuals.weaponBeams
          .filter(visual => visual.weaponDefinitionId === 1)
          .map(visual => ({ ...visual, durationFrames: 4 })),
      },
    }).toEqual(old);
    expect(currentSchema).toBe(25);
    expect(constructionSite).toMatchObject({
      image: 'assets/stations/construction-site.png',
      nativeSize: { width: 79, height: 84 },
      scaffoldOffset: { x: -47.4, y: -33.65 },
      rotationDegrees: 0,
      animation: { frameRate: 13 },
    });
    expect(constructionSite?.animation?.artwork).toHaveLength(8);
    expect(
      constructionSite?.animation?.layers.map(layer =>
        layer.keyframes.reduce((total, frame) => total + frame.duration, 0)
      )
    ).toEqual([39, 39]);
    expect(specialEffects).toHaveLength(4);
    // selecttool (SWF sprite 870, shape 869): eight red 1 px arcs, fitted to
    // the target's mean displayed extent, pulsing 90 % → 10 % → 100 %.
    expect(selectionMarker?.strokes).toHaveLength(8);
    expect(new Set(selectionMarker?.strokes.map(stroke => `${stroke.color}:${stroke.widthPixels}`))).toEqual(
      new Set(['16711680:1'])
    );
    expect(selectionMarker?.bounds).toEqual({ left: -31.5, top: -30.5, right: 31.5, bottom: 32.5 });
    expect(selectionMarker?.sizing).toBe('mean-displayed-extent-at-selection');
    expect(selectionMarker?.alphaByFrame).toEqual([
      0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1,
    ]);
    expect(cloak).toEqual({ fadePerTick: 0.05, playerAlpha: 0.45, npcAlpha: 0 });
    expect(weaponProjectiles).toHaveLength(14);
    expect(currentVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect(oldVersion).toBe(before.version);
    expect(spatial.visuals.entities.find(visual => visual.entityDefinitionId === 6)?.image).toBe(
      'assets/ships/saber-class.png'
    );
    expect(spatial.visuals.entities.find(visual => visual.entityDefinitionId === 70)?.image).toBe(
      'assets/stations/human-starbase.png'
    );
    expect(runtimeAssetUrl('assets/viewport/viewport-background-3.svg')).toBe(
      '/game/assets/backgrounds/purple-nebula.svg'
    );
  });
  it.skipIf(!hasRecoveryEvidence)('rejects ambiguous names, unclassified files and unsafe source/public paths', () => {
    const collision = structuredClone(before);
    collision.content.entityDefinitions.find((entity: { id: number; name: string }) => entity.id === 7)!.name =
      'Saber Class';
    expect(() => planAssetLayout(collision, ['assets/saber.png', 'assets/runabout.png'])).toThrow('collision');
    expect(() => planAssetLayout(before, ['assets/unknown.png'])).toThrow('Unclassified');
    expect(() => planAssetLayout(before, ['assets/../outside.png'])).toThrow('Unsafe');
    expect(() => RuntimeAssetPathsSchema.parse({ 'assets/source.svg': 'assets/../outside.svg' })).toThrow();
    expect(() =>
      RuntimeAssetPathsSchema.parse({ 'assets/a.svg': 'assets/ui/panel.svg', 'assets/b.svg': 'assets/ui/panel.svg' })
    ).toThrow('unique');
    expect(() => runtimeAssetUrl('assets/missing.svg')).toThrow('Missing published asset');
  });
});
