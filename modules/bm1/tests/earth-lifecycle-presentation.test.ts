/** Original receivers consume immutable host projections only. Runtime
 * lifecycle tests separately prove the actual command-derived values/identities.
 */
import { describe, expect, it } from 'vitest';
import { GameModuleSchema } from '@engine/content/schemas/game-module';
import { type PlanetContactView, type SelectedContactView } from '@engine/ui/contact-view';
import type { SelectedTargetView } from '@engine/ui/selected-target-view';
import type { SystemStandingView } from '@engine/ui/system-standing-view';
import { readLocalJson } from '../../../tests/fixtures/local-evidence';
import { createContactReadModel } from '../features/contact/ui/contact-read-model';
import { lifecycleMetadata } from '../features/population/lifecycle-content';
import moduleData from '../public/game/module.json';
import { hudContent } from '../shell/hud/hud-content';
import { layoutHudText } from '../shell/hud/hud-glyphs';
import { localPrestigeText } from '../shell/hud/standing-read-model';
import { createTacticalReadModel } from '../shell/tactical/tactical-read-model';
import { hasRecoveryEvidence } from './recovery-evidence';

const evidence = readLocalJson('analysis/bm1/c2e-composition-2026-10-29/composition-and-art.json');
type EarthPlacement = {
  placementId: string;
  record: number;
  definitionId: number;
  name: string;
  entryScalar: number;
  maximumScalar: number;
};

const definition = GameModuleSchema.parse(moduleData);
const identity = { systemId: 1, relativeX: 0, relativeY: 0 };

describe('Earth contact, tactical and prestige receivers', () => {
  it.skipIf(!hasRecoveryEvidence)('resolves all16 separate source station contacts and real scalar views', () => {
    const earth = definition.systems.find(system => system.id === 1)!;
    expect(earth.stations.map(station => station.id)).toEqual(
      evidence.placements.map((row: { placementId: string }) => row.placementId)
    );
    expect(earth.stations.filter(station => station.name === 'PS-102').map(station => station.id)).toEqual([
      'earth-12',
      'earth-14',
    ]);
    evidence.placements.forEach((row: EarthPlacement) => {
      const station = earth.stations.find(station => station.id === row.placementId)!;
      const contact = {
        ...identity,
        kind: 'station',
        id: `entity-${row.record}`,
        stationId: station.id,
        definitionId: station.structureDefinitionId,
      } satisfies SelectedContactView;
      const model = createContactReadModel(contact, definition);
      expect(model.asset).toBe(`contact-station-${row.definitionId}.svg`);
      expect(model.texts.stationname?.startsWith(`${row.name} - `)).toBe(true);
      const target = {
        ...contact,
        combat: { strength: row.entryScalar, maximumStrength: row.maximumScalar },
      } satisfies SelectedTargetView;
      expect(createTacticalReadModel(target, definition)).toMatchObject({
        asset: `target-pic-${row.definitionId}.svg`,
        coverPercent: 0,
        disabled: false,
      });
    });
  });

  it('retains immutable Earth planet5700 while showing damaged Alpha scalar3', () => {
    const planet = {
      ...identity,
      id: 'entity-2',
      kind: 'planet',
      strength: 5700,
      populationBillions: 7,
    } satisfies PlanetContactView;
    expect(createContactReadModel(planet, definition).texts.strength).toBe('Strength: 5700');
    const target = {
      ...identity,
      kind: 'station',
      id: 'entity-3',
      definitionId: 70,
      stationId: 'earth-stardock-alpha',
      combat: { strength: 3, maximumStrength: 3000 },
    } satisfies SelectedTargetView;
    expect(createTacticalReadModel(target, definition)).toMatchObject({ coverPercent: 99.9, disabled: true });
  });

  it('preflights exact ISS names and class selectors for all seven possible replacement types', () => {
    [33, 34, 35, 36, 37, 38, 6].forEach(definitionId => {
      const ship = definition.content.entityDefinitions.find(entity => entity.id === definitionId)!;
      lifecycleMetadata.names.forEach(name => {
        const displayName = `ISS ${name}`;
        const contact = {
          ...identity,
          id: 'entity-20',
          kind: 'npc-ship',
          definitionId,
          raceId: null,
          displayName,
          alert: 'peaceful',
          targetsPlayer: false,
        } satisfies SelectedContactView;
        expect(createContactReadModel(contact, definition).texts).toEqual({
          shipname: displayName,
          shipclass: ship.name,
        });
      });
      const target = {
        ...identity,
        id: 'entity-20',
        kind: 'npc-ship',
        definitionId,
        displayName: 'ISS Test',
        hull: ship.maximumHull,
        shields: ship.maximumShields,
      } satisfies SelectedTargetView;
      expect(createTacticalReadModel(target, definition)).toMatchObject({
        asset: `target-pic-${definitionId}.svg`,
        label: 'ISS Test',
        coverPercent: 0,
      });
    });
  });

  it('writes current signed Earth prestige into the original local receiver', () => {
    const field = hudContent.planes.flatMap(plane => plane.fields).find(field => field.variable === 'localprestige')!;
    [100, 84, 0, -1, -50.1].forEach(value => {
      const standing = { systemId: 1, value } satisfies SystemStandingView;
      expect(localPrestigeText(standing)).toBe(`Local Prestige: ${Math.floor(value)}%`);
      expect(() => layoutHudText(field, localPrestigeText(standing))).not.toThrow();
    });
  });
});
