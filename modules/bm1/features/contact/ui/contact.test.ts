import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createGameModule } from '@engine/content/game-module';
import { GameModuleSchema } from '@engine/content/schemas/game-module';
import { effectivePresentationDefinition } from '@engine/simulation/features/effective-stations';
import { ConstructionStateSchema } from '@engine/simulation/model/construction-state';
import { type PlanetContactView, type SelectedContactView } from '@engine/ui/contact-view';
import { readLocalJson } from '../../../../../tests/fixtures/local-evidence';
import moduleData from '../../../public/game/module.json';
import { rules } from '../../../rules';
import { hasRecoveryEvidence, type HashedFile } from '../../../tests/recovery-evidence';
import { contactAsset, ContactContentSchema } from './contact-content';
import { createContactController } from './contact-controller';
import raw from './contact-data.json';
import { contactSceneAssets } from './contact-presentation';
import { createContactReadModel } from './contact-read-model';
import { requestContactHail } from './hail-access';

const provenance = readLocalJson('modules/bm1/recovery/ui/contact-provenance.json');

const definition = GameModuleSchema.parse(moduleData);
const identity = { id: 'entity-2', systemId: 1, relativeX: 0, relativeY: 0 };
const planet = { ...identity, kind: 'planet', strength: null, populationBillions: null } satisfies PlanetContactView;
const npc = {
  ...identity,
  kind: 'npc-ship',
  raceId: null,
  displayName: null,
  definitionId: 7,
  alert: 'peaceful',
  targetsPlayer: false,
} satisfies SelectedContactView;
const station = {
  ...identity,
  kind: 'station',
  definitionId: 70,
  stationId: 'earth-stardock-alpha',
} satisfies SelectedContactView;
if (station.kind !== 'station') throw new Error('Expected station fixture');

describe('bounded source contact presentation', () => {
  it.each([70, 82, 85, 89])('routes completed construction type %i using effective placements', definitionId => {
    const game = createGameModule(moduleData, rules);
    const built = {
      id: 'constructed-1',
      structureDefinitionId: definitionId,
      systemId: 1,
      name: 'Survey Array',
      positionOffset: { x: 0, y: 0 },
      rotationDegrees: 0,
      destinationSystemId: definitionId === 85 ? 2 : null,
      phase: { kind: 'complete' },
    };
    const construction = ConstructionStateSchema.parse({
      revision: 1,
      nextStationSequence: 2,
      plans: Array(9).fill(null),
      stations: [built],
      deployments: [],
    });
    const effective = effectivePresentationDefinition(construction, game);
    const selected = { ...station, definitionId, stationId: built.id };
    const open = vi.fn();
    const refuse = vi.fn();
    requestContactHail(
      selected,
      null,
      {
        x: 300,
        y: 225,
        headingDegrees: 0,
        width: 10,
        height: 10,
        boundsWidth: 10,
        boundsHeight: 10,
        zoom: 1,
      },
      effective,
      open,
      refuse
    );
    expect(refuse).not.toHaveBeenCalled();
    if (definitionId === 85) {
      expect(open).not.toHaveBeenCalled();
      return;
    }
    expect(open).toHaveBeenCalledExactlyOnceWith('selected', selected.id);
    const model = createContactReadModel(selected, effective);
    expect(model.plane.id).toBe('UI-19');
    if (definitionId === 82) {
      expect(model.asset).toBeNull();
      expect(model.texts.stationname).toBe('Survey Array - Dyson Sphere');
      return;
    }
    expect(model.asset).toBe(`contact-station-${definitionId}.svg`);
    expect(
      contactSceneAssets({
        definition: effective,
        systemId: built.systemId,
        stationDefinitionIds: [definitionId],
        equipmentOfferIds: [],
        stationMarket: false,
      })
    ).toContain(contactAsset(model.asset!));
    if (definitionId === 89) {
      const alpha = definition.systems[0]!.stations.find(placement => placement.name === 'Alpha Array')!;
      const authored = createContactReadModel({ ...selected, stationId: alpha.id }, definition);
      expect(model.plane).toEqual(authored.plane);
      expect(model.asset).toBe(authored.asset);
      expect(model.texts.stationname).toBe('Survey Array - Subspace Comm Station');
    }
  });

  it.skipIf(!hasRecoveryEvidence).each([4, 38, 45])(
    'preflights system%i original surface/listings and every authored station',
    systemId => {
      const system = definition.systems.find(system => system.id === systemId)!;
      const model = createContactReadModel(
        { ...planet, systemId, strength: systemId === 45 ? 5980 : system.initialStrength },
        definition
      );
      expect(model.asset).toBe(`contact-planet-${systemId}.svg`);
      expect(model.texts).toEqual({
        commname: system.name,
        commtext: system.planet.description,
        govttype: systemId === 4 ? 'Earth Empire' : 'Klingon Empire',
        strength: `Strength: ${systemId === 45 ? 5980 : system.initialStrength}`,
      });
      const artwork = JSON.parse(
        readFileSync(
          new URL('../../../../../analysis/bm1/COMMUNICATION_ARTWORK_RECOVERY.json', import.meta.url),
          'utf8'
        )
      );
      const surface = artwork.nestedInstances
        .find((item: { name: string }) => item.name === 'surfacetype')
        .selections.find((item: { selectedFrame: number }) => item.selectedFrame === system.planet.surfaceTypeId);
      const svg = readFileSync(new URL(`../../../recovery/ui/contact-assets/${model.asset}`, import.meta.url), 'utf8');
      surface.bitmaps.forEach((bitmap: { file: string }) => {
        expect(svg).toContain(
          readFileSync(new URL(`../../../../../analysis/bm1/${bitmap.file}`, import.meta.url)).toString('base64')
        );
      });
      // All six empty Hos'Ichu listing slots stay empty; ordinary planet offers
      // retain their authored source selector positions in the prepared artwork.
      if (systemId === 45) expect(svg.match(/<image /g)).toHaveLength(surface.bitmaps.length);
      system.stations.forEach(placement => {
        const contact = createContactReadModel(
          { ...station, systemId, definitionId: placement.structureDefinitionId, stationId: placement.id },
          definition
        );
        const type = raw.stations.find(type => type.definitionId === placement.structureDefinitionId)!;
        expect(contact.asset).toBe(type.asset);
        expect(contact.texts.stationname).toBe(`${placement.name} - ${type.typeLabel}`);
      });
    }
  );
  it('uses current signed strength in original planet receiver without copying the initial definition', () => {
    [5980, 0, -10].forEach(strength => {
      expect(createContactReadModel({ ...planet, systemId: 12, strength }, definition).texts.strength).toBe(
        `Strength: ${strength}`
      );
    });
    expect(
      createContactReadModel({ ...planet, systemId: 12, strength: null }, definition).texts.strength
    ).toBeUndefined();
  });
  it('projects Galor class without fabricating portrait, identity or ordinary encounter', () => {
    const contact = createContactReadModel({ ...npc, definitionId: 31, systemId: 50 }, definition);
    expect(contact.texts).toEqual({ shipclass: 'Galor Class' });
    expect(contact.asset).toBeNull();
  });
  it.skipIf(!hasRecoveryEvidence)(
    'preflights Cardassia, all positional offers and seven distinct station contacts',
    () => {
      const system = definition.systems.find(candidate => candidate.id === 50)!;
      const model = createContactReadModel({ ...planet, systemId: 50 }, definition);
      expect(model.asset).toBe('contact-planet-50.svg');
      expect(model.texts).toEqual({
        commname: 'Cardassia',
        commtext: system.planet.description,
        govttype: 'Cardassian Order',
      });
      expect(system.planet.offeredEntityDefinitionIds).toEqual([31, 32, 16, null, null, null]);
      expect(system.stations).toHaveLength(7);
      expect(new Set(system.stations.map(placement => placement.id)).size).toBe(7);
      const labels: Readonly<Record<number, string>> = {
        75: 'Trade Station',
        76: 'Bar',
        78: 'Ore Station',
        88: 'Cardassian Starbase',
      };
      system.stations.forEach(placement => {
        const contact = createContactReadModel(
          { ...station, systemId: 50, definitionId: placement.structureDefinitionId, stationId: placement.id },
          definition
        );
        expect(contact.asset).toBe('contact-station-' + placement.structureDefinitionId + '.svg');
        expect(contact.texts.stationname).toBe(placement.name + ' - ' + labels[placement.structureDefinitionId]);
      });
      const starbase = readFileSync(
        new URL('../../../recovery/ui/contact-assets/contact-station-88.svg', import.meta.url),
        'utf8'
      );
      expect(starbase).toContain(
        readFileSync(new URL('../../../../../analysis/bm1/media/Media-193.png', import.meta.url)).toString('base64')
      );
      // Static ship class does not create an ordinary actor, portrait or stock.
      expect(createContactReadModel({ ...npc, definitionId: 16, systemId: 50 }, definition).texts).toEqual({
        shipclass: 'Hideki Class',
      });
    }
  );
  it('preflights Romulus, its positional offers and all eight actual station selectors', () => {
    const system = definition.systems.find(candidate => candidate.id === 31)!;
    const model = createContactReadModel({ ...planet, systemId: 31 }, definition);
    expect(model.asset).toBe('contact-planet-31.svg');
    expect(model.texts).toEqual({
      commname: 'Romulus',
      commtext: system.planet.description,
      govttype: 'Romulan Empire',
    });
    expect(system.planet.offeredEntityDefinitionIds).toEqual([29, 28, 27, null, null, null]);
    expect(system.stations).toHaveLength(8);
    expect(new Set(system.stations.map(placement => placement.id)).size).toBe(8);
    const labels: Readonly<Record<number, string>> = {
      75: 'Trade Station',
      76: 'Bar',
      78: 'Ore Station',
      83: 'Maintenance Station',
      84: 'Habitat Station',
      86: 'Defense Platform',
      87: 'Advanced Defense Platform',
      90: 'Romulan Starbase',
    };
    system.stations.forEach(placement => {
      const contact = createContactReadModel(
        { ...station, systemId: 31, definitionId: placement.structureDefinitionId, stationId: placement.id },
        definition
      );
      expect(contact.asset).toBe('contact-station-' + placement.structureDefinitionId + '.svg');
      expect(contact.texts.stationname).toBe(placement.name + ' - ' + labels[placement.structureDefinitionId]);
    });
    expect(createContactReadModel({ ...npc, definitionId: 29, systemId: 31 }, definition).texts).toEqual({
      shipclass: 'Romulan Scout',
    });
  });
  it.skipIf(!hasRecoveryEvidence)(
    'preflights actual Ferenginar and every distinct station with source labels and Media191',
    () => {
      const system = definition.systems.find(candidate => candidate.id === 14)!;
      const model = createContactReadModel({ ...planet, systemId: 14 }, definition);
      expect(model.asset).toBe('contact-planet-14.svg');
      expect(model.texts).toEqual({
        commname: 'Ferenginar',
        commtext: system.planet.description,
        govttype: 'Ferengi Alliance',
      });
      expect(system.stations).toHaveLength(6);
      expect(new Set(system.stations.map(placement => placement.id)).size).toBe(6);
      const labels: Readonly<Record<number, string>> = { 75: 'Trade Station', 76: 'Bar', 83: 'Maintenance Station' };
      system.stations.forEach(placement => {
        const contact = createContactReadModel(
          { ...station, systemId: 14, definitionId: placement.structureDefinitionId, stationId: placement.id },
          definition
        );
        expect(contact.asset).toBe('contact-station-' + placement.structureDefinitionId + '.svg');
        expect(contact.texts.stationname).toBe(placement.name + ' - ' + labels[placement.structureDefinitionId]);
      });
      const maintenance = readFileSync(
        new URL('../../../recovery/ui/contact-assets/contact-station-83.svg', import.meta.url),
        'utf8'
      );
      expect(maintenance).toContain(
        readFileSync(new URL('../../../../../analysis/bm1/media/Media-191.png', import.meta.url)).toString('base64')
      );
      // Recovering content inspection grants no source-generated merchant stock,
      // arbitrary actor names, race portrait, station strength or trade action.
      expect(createContactReadModel({ ...npc, definitionId: 18, systemId: 14 }, definition).texts).toEqual({
        shipclass: 'Ferengi Shuttle',
      });
    }
  );
  it('renders the actual Klingon surface and all eight source stations with original type labels', () => {
    const system = definition.systems.find(candidate => candidate.id === 43)!;
    const model = createContactReadModel({ ...planet, systemId: 43 }, definition);
    expect(model.asset).toBe('contact-planet-43.svg');
    expect(model.texts).toEqual({
      commname: system.name,
      commtext: system.planet.description,
      govttype: definition.governments.find(government => government.id === system.governmentId)!.name,
    });
    expect(system.stations).toHaveLength(8);
    const labels: Readonly<Record<number, string>> = {
      79: 'Klingon Starbase',
      80: 'Klingon Shipyard',
      81: 'Klingon Heavy Shipyard',
    };
    system.stations.forEach(placement => {
      const contact = createContactReadModel(
        { ...station, systemId: 43, definitionId: placement.structureDefinitionId, stationId: placement.id },
        definition
      );
      expect(contact.asset).toBe(`contact-station-${placement.structureDefinitionId}.svg`);
      expect(contact.texts.stationname).toBe(`${placement.name} - ${labels[placement.structureDefinitionId]}`);
    });
  });
  it('uses actual module surface/content, leaving unavailable current state and dynamic identities blank', () => {
    const p = createContactReadModel(planet, definition);
    expect(p.texts).toEqual({
      commname: 'Earth',
      commtext: definition.systems[0]!.planet.description,
      govttype: 'Earth Empire',
    });
    expect(p.asset).toBe('contact-planet-1.svg');
    expect(p.texts.population).toBeUndefined();
    expect(p.texts.strength).toBeUndefined();
    const ship = createContactReadModel(npc, definition);
    expect(ship.texts).toEqual({ shipclass: 'Danube Runabout' });
    expect(ship.asset).toBeNull();
    expect(Object.isFrozen(ship.texts)).toBe(true);
    expect(Object.isFrozen(ship.plane.fields)).toBe(true);
  });
  it('uses source station type labels rather than entity catalog substitutes', () => {
    expect(createContactReadModel(station, definition).texts.stationname).toBe('Stardock Alpha - Earth Starbase');
    const vulcan = {
      ...identity,
      systemId: 12,
      kind: 'station',
      definitionId: 72,
      stationId: definition.systems[1]!.stations[0]!.id,
    } satisfies SelectedContactView;
    expect(createContactReadModel(vulcan, definition).texts.stationname).toBe(
      `${definition.systems[1]!.stations[0]!.name} - Vulcan University`
    );
  });
  it.skipIf(!hasRecoveryEvidence)(
    'renders the actual neutral planet and all six stations with source type labels',
    () => {
      const system = definition.systems.find(candidate => candidate.id === 6)!;
      const neutralPlanet = createContactReadModel({ ...planet, systemId: system.id }, definition);
      expect(neutralPlanet.asset).toBe('contact-planet-6.svg');
      expect(neutralPlanet.texts).toEqual({
        commname: 'New Switzerland',
        commtext: system.planet.description,
        govttype: 'Independent',
      });
      expect(system.stations).toHaveLength(6);
      const labels: Readonly<Record<number, string>> = {
        75: 'Trade Station',
        76: 'Bar',
        84: 'Habitat Station',
        86: 'Defense Platform',
        87: 'Advanced Defense Platform',
      };
      system.stations.forEach(placement => {
        const model = createContactReadModel(
          { ...station, systemId: system.id, definitionId: placement.structureDefinitionId, stationId: placement.id },
          definition
        );
        expect(model.asset).toBe(`contact-station-${placement.structureDefinitionId}.svg`);
        expect(model.texts.stationname).toBe(`${placement.name} - ${labels[placement.structureDefinitionId]}`);
      });
      const neutralSurface = readFileSync(
        new URL('../../../recovery/ui/contact-assets/contact-planet-6.svg', import.meta.url),
        'utf8'
      );
      expect(neutralSurface).not.toBe(
        readFileSync(new URL('../../../recovery/ui/contact-assets/contact-planet-1.svg', import.meta.url), 'utf8')
      );
    }
  );
  it('fails unknown owners and unsupported source glyphs before painting a contact', () => {
    expect(() => createContactReadModel({ ...planet, systemId: 999 }, definition)).toThrow(/system/);
    expect(() => createContactReadModel({ ...station, stationId: 'absent' }, definition)).toThrow(/placement/);
    expect(() => createContactReadModel({ ...npc, definitionId: 999 }, definition)).toThrow(/definition/);
    const unsupported = structuredClone(moduleData);
    unsupported.systems[0]!.planet.description = 'Unsupported 🛰';
    expect(() => createContactReadModel(planet, GameModuleSchema.parse(unsupported))).toThrow(/glyph unavailable/);
  });
  it('owns isolated attachment/growth and removes stale selected contacts without touching selection', () => {
    const first = createContactController();
    const other = createContactController();
    first.open('selected', 'entity-4');
    expect(first.getSnapshot()).toEqual({
      route: 'selected',
      id: 'entity-4',
      scale: 0,
      purchaseHint: 'none',
      hostility: 'none',
      reply: 'none',
      revision: 1,
    });
    first.advance();
    expect(first.getSnapshot().scale).toBe(20);
    Array.from({ length: 10 }).forEach(() => first.advance());
    expect(first.getSnapshot().scale).toBe(100);
    first.reconcile('entity-2', 'entity-4');
    expect(first.getSnapshot().route).toBe('selected');
    first.reconcile('entity-2', 'entity-3');
    expect(first.getSnapshot().route).toBeNull();
    first.open('planet', 'entity-2');
    // Every open, including a re-hail, starts a new display-rate attachment.
    expect(first.getSnapshot()).toMatchObject({ scale: 0, revision: 2 });
    first.open('planet', 'entity-2');
    expect(first.getSnapshot().revision).toBe(3);
    first.reconcile(null, 'entity-3');
    expect(first.getSnapshot().route).toBeNull();
    expect(other.getSnapshot()).toEqual({
      route: null,
      id: null,
      scale: 0,
      purchaseHint: 'none',
      hostility: 'none',
      reply: 'none',
      revision: 0,
    });
    expect(() => first.open('selected', '')).toThrow();
  });
  it('rejects unsafe/inverted source geometry and missing Exit owner', () => {
    const geometry = structuredClone(raw);
    geometry.planes[0]!.controls[0]!.right = 0;
    expect(() => ContactContentSchema.parse(geometry)).toThrow(/Hit extent/);
    const exit = structuredClone(raw);
    exit.planes[0]!.controls = exit.planes[0]!.controls.filter(c => c.offset !== 38099);
    expect(() => ContactContentSchema.parse(exit)).toThrow(/Exit owner/);
    const unsafe = structuredClone(raw);
    unsafe.planets[0]!.asset = '../outside.svg';
    expect(() => ContactContentSchema.parse(unsafe)).toThrow();
  });
  it.skipIf(!hasRecoveryEvidence)(
    'authenticates maintained passive art and preserves distinct actual contact surfaces and station color transform',
    () => {
      provenance.files.forEach((record: HashedFile) => {
        const bytes = readFileSync(new URL(`../../../recovery/ui/contact-assets/${record.file}`, import.meta.url));
        expect(createHash('sha256').update(bytes).digest('hex')).toBe(record.sha256);
        expect(bytes.toString()).not.toMatch(/<(?:script|foreignObject|iframe)\b|\bon\w+\s*=/i);
      });
      const planetSvg = readFileSync(
        new URL('../../../recovery/ui/contact-assets/contact-planet-1.svg', import.meta.url),
        'utf8'
      );
      const sourceSurface = readFileSync(new URL('../../../../../analysis/bm1/media/Media-52.png', import.meta.url));
      expect(planetSvg).toContain(sourceSurface.toString('base64'));
      expect(
        readFileSync(new URL('../../../recovery/ui/contact-assets/contact-station-70.svg', import.meta.url), 'utf8')
      ).toContain('color-interpolation-filters="sRGB"');
    }
  );
});
