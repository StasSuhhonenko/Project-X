import { describe, expect, it } from 'vitest';
import { GameModuleSchema } from '@engine/content/schemas/game-module';
import type { SelectedTargetView } from '@engine/ui/selected-target-view';
import constructionData from '../../features/construction/construction-data.json';
import moduleData from '../../public/game/module.json';
import { TacticalContentSchema } from './tactical-content';
import { createTacticalController, isTacticalDeselectKey } from './tactical-controller';
import raw from './tactical-data.json';
import { createTacticalReadModel } from './tactical-read-model';

const definition = GameModuleSchema.parse(moduleData);
const npc = {
  kind: 'npc-ship',
  displayName: null,
  id: 'entity-4',
  definitionId: 7,
  systemId: 1,
  relativeX: 100,
  relativeY: 0,
  hull: 10,
  shields: 100,
} satisfies SelectedTargetView;
if (npc.kind !== 'npc-ship') throw new Error('Expected NPC fixture');

describe('UI-10 source target presentation', () => {
  it('publishes only changed exposure/position and retains settled snapshot identities', () => {
    const controller = createTacticalController();
    let publications = 0;
    const unsubscribe = controller.subscribe(() => {
      publications += 1;
    });
    const closed = controller.getSnapshot();
    controller.select(false);
    controller.advance();
    expect(controller.getSnapshot()).toBe(closed);
    expect(publications).toBe(0);
    controller.select(true);
    Array.from({ length: 40 }).forEach(() => controller.advance());
    const opened = controller.getSnapshot();
    expect(opened).toEqual({ parentY: 410, open: true });
    expect(publications).toBe(6); // Selection plus five clamped source frames.
    const before = publications;
    controller.select(true);
    controller.advance();
    expect(controller.getSnapshot()).toBe(opened);
    expect(publications).toBe(before);
    controller.select(false);
    Array.from({ length: 40 }).forEach(() => controller.advance());
    const settled = controller.getSnapshot();
    expect(settled).toEqual({ parentY: 500, open: false });
    expect(publications).toBe(12);
    controller.advance();
    expect(controller.getSnapshot()).toBe(settled);
    unsubscribe();
  });
  it('has a target picture for every authored and buildable station, including the Sphere and generator', () => {
    const stationIds = new Set([
      ...definition.systems.flatMap(system => system.stations.map(station => station.structureDefinitionId)),
      ...constructionData.stations.map(station => station.structureId),
    ]);
    const previewIds = new Set(raw.previews.map(preview => preview.definitionId));
    expect([...stationIds].filter(id => !previewIds.has(id))).toEqual([]);
    expect(previewIds.has(82) && previewIds.has(85)).toBe(true);
  });
  it('resolves actual Galor selector31 separately from Minion16', () => {
    expect(
      createTacticalReadModel({ ...npc, definitionId: 31, systemId: 50, hull: 450, shields: 100 }, definition)
    ).toMatchObject({ asset: 'target-pic-31.svg', label: 'Galor Class' });
    expect(raw.previews.filter(preview => preview.definitionId === 31)).toEqual([
      { definitionId: 31, asset: 'target-pic-31.svg' },
    ]);
  });
  it('resolves Hideki and all seven Cardassia station targets without inferred station durability', () => {
    const system = definition.systems.find(candidate => candidate.id === 50)!;
    expect(system.stations).toHaveLength(7);
    system.stations.forEach((station, index) => {
      expect(
        createTacticalReadModel(
          {
            kind: 'station',
            combat: null,
            id: 'cardassia-station-' + index,
            stationId: station.id,
            definitionId: station.structureDefinitionId,
            systemId: 50,
            relativeX: station.positionOffset.x,
            relativeY: station.positionOffset.y,
          },
          definition
        )
      ).toMatchObject({
        asset: 'target-pic-' + station.structureDefinitionId + '.svg',
        coverPercent: null,
        disabled: false,
      });
    });
    expect(
      createTacticalReadModel({ ...npc, definitionId: 16, systemId: 50, hull: 50, shields: 50 }, definition)
    ).toMatchObject({ asset: 'target-pic-16.svg', coverPercent: 0, label: 'Hideki Class' });
  });
  it('resolves the actual Romulan Scout and every Romulus station without mutable durability', () => {
    const system = definition.systems.find(candidate => candidate.id === 31)!;
    expect(system.stations).toHaveLength(8);
    system.stations.forEach((station, index) => {
      expect(
        createTacticalReadModel(
          {
            kind: 'station',
            combat: null,
            id: 'romulus-station-' + index,
            stationId: station.id,
            definitionId: station.structureDefinitionId,
            systemId: 31,
            relativeX: station.positionOffset.x,
            relativeY: station.positionOffset.y,
          },
          definition
        )
      ).toMatchObject({
        asset: 'target-pic-' + station.structureDefinitionId + '.svg',
        coverPercent: null,
        disabled: false,
      });
    });
    expect(
      createTacticalReadModel({ ...npc, definitionId: 29, systemId: 31, hull: 25, shields: 50 }, definition)
    ).toMatchObject({ asset: 'target-pic-29.svg', coverPercent: 0, label: 'Romulan Scout' });
  });
  it('resolves Ferengi Shuttle and every actual Ferenginar station without inferred durability', () => {
    const system = definition.systems.find(candidate => candidate.id === 14)!;
    expect(system.stations).toHaveLength(6);
    system.stations.forEach((station, index) => {
      const model = createTacticalReadModel(
        {
          kind: 'station',
          combat: null,
          id: 'ferengi-station-' + index,
          stationId: station.id,
          definitionId: station.structureDefinitionId,
          systemId: 14,
          relativeX: station.positionOffset.x,
          relativeY: station.positionOffset.y,
        },
        definition
      );
      expect(model).toMatchObject({
        asset: 'target-pic-' + station.structureDefinitionId + '.svg',
        coverPercent: null,
        disabled: false,
      });
    });
    expect(
      createTacticalReadModel({ ...npc, definitionId: 18, systemId: 14, hull: 25, shields: 50 }, definition)
    ).toMatchObject({ asset: 'target-pic-18.svg', coverPercent: 0, label: 'Ferengi Shuttle' });
  });
  it("resolves every Klingon-world station and the source B'rel target selector", () => {
    const system = definition.systems.find(candidate => candidate.id === 43)!;
    expect(system.stations).toHaveLength(8);
    system.stations.forEach((station, index) => {
      expect(
        createTacticalReadModel(
          {
            kind: 'station',
            combat: null,
            id: `klingon-station-${index}`,
            stationId: station.id,
            definitionId: station.structureDefinitionId,
            systemId: 43,
            relativeX: station.positionOffset.x,
            relativeY: station.positionOffset.y,
          },
          definition
        )
      ).toMatchObject({
        asset: `target-pic-${station.structureDefinitionId}.svg`,
        coverPercent: null,
        disabled: false,
      });
    });
    expect(
      createTacticalReadModel({ ...npc, definitionId: 39, systemId: 43, hull: 50, shields: 40 }, definition)
    ).toMatchObject({ asset: 'target-pic-39.svg', coverPercent: 0 });
  });
  it('resolves every neutral-world station selector without inventing station durability', () => {
    const system = definition.systems.find(candidate => candidate.id === 6)!;
    expect(system.stations).toHaveLength(6);
    system.stations.forEach((station, index) => {
      const model = createTacticalReadModel(
        {
          kind: 'station',
          combat: null,
          id: `station-${index}`,
          stationId: station.id,
          definitionId: station.structureDefinitionId,
          systemId: system.id,
          relativeX: station.positionOffset.x,
          relativeY: station.positionOffset.y,
        },
        definition
      );
      expect(model).toMatchObject({
        asset: `target-pic-${station.structureDefinitionId}.svg`,
        coverPercent: null,
        disabled: false,
      });
    });
  });
  it('maps physical source189 with Shift and keeps the no-code browser fallback bounded', () => {
    expect(isTacticalDeselectKey({ code: 'Minus', key: '-' })).toBe(true);
    expect(isTacticalDeselectKey({ code: 'Minus', key: '_' })).toBe(true);
    expect(isTacticalDeselectKey({ code: '', key: '_' })).toBe(true);
    expect(isTacticalDeselectKey({ code: 'NumpadSubtract', key: '-' })).toBe(false);
    expect(isTacticalDeselectKey({ code: 'Escape', key: 'Escape' })).toBe(false);
    expect(isTacticalDeselectKey({ code: '', key: 'q' })).toBe(false);
  });
  it('tracks depletion from hull alone, strict disabled threshold and source bearing rounding', () => {
    const maximum = definition.content.entityDefinitions.find(e => e.id === 7)!.maximumHull;
    const model = createTacticalReadModel({ ...npc, hull: maximum * 0.05 }, definition)!;
    expect(model.coverPercent).toBe(95);
    expect(model.disabled).toBe(false);
    expect(model.arrowDegrees).toBe(90);
    expect(
      createTacticalReadModel({ ...npc, hull: maximum * 0.049, relativeX: 0, relativeY: -10 }, definition)
    ).toMatchObject({ disabled: true, arrowDegrees: 0 });
    expect(createTacticalReadModel({ ...npc, hull: maximum * 1.1, shields: 0 }, definition)!.coverPercent).toBeCloseTo(
      -10
    );
    expect(Object.isFrozen(model)).toBe(true);
  });
  it('keeps absent station strength unknown and fails explicitly for unstaged source selectors', () => {
    const station = {
      kind: 'station',
      combat: null,
      id: 'entity-3',
      stationId: 'stardock-alpha',
      definitionId: 70,
      systemId: 1,
      relativeX: -10,
      relativeY: 0,
    } satisfies SelectedTargetView;
    expect(createTacticalReadModel(station, definition)).toMatchObject({
      coverPercent: null,
      disabled: false,
      arrowDegrees: 270,
    });
    expect(createTacticalReadModel(null, definition)).toBeNull();
    expect(() => createTacticalReadModel({ ...npc, definitionId: 999 }, definition)).toThrow(/artwork or definition/);
  });
  it('reverses closing on reselection and clamps both source slide endpoints without global state', () => {
    const first = createTacticalController();
    const second = createTacticalController();
    first.select(true);
    first.advance();
    expect(first.getSnapshot().parentY).toBe(480);
    first.advance();
    first.advance();
    first.advance();
    first.advance();
    expect(first.getSnapshot().parentY).toBe(410);
    first.select(false);
    first.advance();
    expect(first.getSnapshot().parentY).toBe(430);
    first.select(true);
    first.advance();
    expect(first.getSnapshot().parentY).toBe(410);
    first.select(false);
    Array.from({ length: 6 }).forEach(() => first.advance());
    expect(first.getSnapshot().parentY).toBe(500);
    expect(second.getSnapshot()).toEqual({ parentY: 500, open: false });
  });
  it('rejects duplicate preview owners, unsafe asset paths and inverted SCAN geometry', () => {
    const duplicate = structuredClone(raw);
    duplicate.previews.push(duplicate.previews[0]!);
    expect(() => TacticalContentSchema.parse(duplicate)).toThrow(/Duplicate/);
    expect(() => TacticalContentSchema.parse({ ...raw, arrow: '../remote.svg' })).toThrow();
    expect(() => TacticalContentSchema.parse({ ...raw, scan: { ...raw.scan, right: 0 } })).toThrow(/SCAN/);
  });
});
