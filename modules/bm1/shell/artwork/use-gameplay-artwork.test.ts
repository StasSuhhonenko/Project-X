/** Gameplay preparation sets derived from real BM1 content: what the HUD gates
 * on, and what a system prepares for its local interactions. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createGameModule } from '@engine/content/game-module';
import { createPixiSceneDefinition } from '@engine/rendering/pixi/configuration';
import { contactAsset, contactContent } from '../../features/contact/ui/contact-content';
import { shipyardVesselAssets } from '../../features/shipyard/ui/shipyard-preview';
import { merchantArtworkAssets } from '../../features/trade/ui/merchant-panel';
import { navigationVesselAssets } from '../../features/travel/ui/navigation-panels';
import spatialData from '../../public/game/spatial.json';
import { rules } from '../../rules';
import { hudAsset, hudContent } from '../hud/hud-content';
import { actorExplosionAsset, actorExplosionAssets } from '../tactical/actor-explosion';
import { tacticalDefinitionAssets } from '../tactical/tactical-content';
import { localInteractionAssets } from './local-preparation';
import { combinedReadiness, hudArtworkAssets } from './use-gameplay-artwork';

const game = createGameModule(JSON.parse(readFileSync('modules/bm1/public/game/module.json', 'utf8')), rules);
const definition = createPixiSceneDefinition(game.definition, spatialData);
const earth = definition.systems.find(system => system.id === 1)!;

describe('HUD artwork', () => {
  it('covers every HUD section and death frame, but no panel or portrait art', () => {
    const assets = hudArtworkAssets();
    expect(hudContent.planes.every(plane => assets.includes(hudAsset(plane.asset)))).toBe(true);
    expect(actorExplosionAssets.every(file => assets.includes(actorExplosionAsset(file)))).toBe(true);
    expect(assets.some(asset => /\/(?:contact|map|travel|shipyard|repair|communication|tactical)\//.test(asset))).toBe(
      false
    );
  });
});

describe('local interaction preparation', () => {
  const assets = localInteractionAssets({
    definition,
    systemId: earth.id,
    playerDefinitionId: game.definition.starts[0]!.player.entityDefinitionId,
    npcDefinitionIds: [44],
    equipment: null,
  });

  it('includes the planet and every local station portrait, so first contact needs no decode', () => {
    const planet = contactContent.planets.find(planet => planet.systemId === earth.id)!;
    expect(assets).toContain(contactAsset(planet.asset));
    const stations = contactContent.stations.filter(station =>
      earth.stations.some(placement => placement.structureDefinitionId === station.definitionId)
    );
    expect(stations.length).toBeGreaterThan(0);
    stations.forEach(station => expect(assets).toContain(contactAsset(station.asset)));
    contactContent.planes.forEach(plane => expect(assets).toContain(contactAsset(plane.asset)));
  });

  it('includes nested panels, the planet listing, navigation and local tactical portraits', () => {
    merchantArtworkAssets().forEach(asset => expect(assets).toContain(asset));
    earth.planet.offeredEntityDefinitionIds
      .flatMap(id => (id === null ? [] : shipyardVesselAssets(id)))
      .forEach(asset => expect(assets).toContain(asset));
    navigationVesselAssets(game.definition.starts[0]!.player.entityDefinitionId).forEach(asset =>
      expect(assets).toContain(asset)
    );
    [...earth.stations.map(station => station.structureDefinitionId), 44]
      .flatMap(tacticalDefinitionAssets)
      .forEach(asset => expect(assets).toContain(asset));
  });

  it('is bounded to the system: other planets are not prepared', () => {
    const elsewhere = contactContent.planets
      .filter(planet => planet.systemId !== earth.id)
      .map(planet => contactAsset(planet.asset));
    expect(elsewhere.some(asset => assets.includes(asset))).toBe(false);
    expect(new Set(assets).size).toBe(assets.length);
  });
});

describe('combinedReadiness', () => {
  it('lets failure dominate and requires every part for readiness', () => {
    expect(combinedReadiness('ready', 'failed', 'loading')).toBe('failed');
    expect(combinedReadiness('ready', 'loading')).toBe('loading');
    expect(combinedReadiness('ready', 'ready')).toBe('ready');
  });
});
