/** Unusual Cube dimensions and resource maxima exercise consumed views.
 * Generic modifier/focus/readiness behavior remains in the existing UI suites. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameModuleSchema } from '@engine/content/schemas/game-module';
import type { GameHudView } from '@engine/ui/game-hud-view';
import { readLocalJson } from '../../../tests/fixtures/local-evidence';
import { createContactReadModel } from '../features/contact/ui/contact-read-model';
import { repairContent } from '../features/repair/ui/repair-content';
import { repairScale } from '../features/repair/ui/repair-controller';
import { travelContent } from '../features/travel/ui/travel-content';
import moduleData from '../public/game/module.json';
import { playerActorScale } from '../shell/artwork/player-actor-scale';
import { playerHull, PlayerHullArtSchema, type PlayerHull } from '../shell/artwork/player-hull-art';
import hullRaw from '../shell/artwork/player-hull-art.json';
import { runtimeAssetPaths } from '../shell/artwork/runtime-assets';
import { entryContent, EntryContentSchema } from '../shell/entry/entry-content';
import { createEntryController, entryStartRequest } from '../shell/entry/entry-controller';
import entryRaw from '../shell/entry/entry-data.json';
import { createHudReadModel } from '../shell/hud/hud-read-model';
import { createTacticalReadModel } from '../shell/tactical/tactical-read-model';
import { terminalContent } from '../shell/terminal/terminal-content';
import { hasRecoveryEvidence, type HashedFile } from './recovery-evidence';

const provenance = readLocalJson('modules/bm1/recovery/ui/asset-provenance.json');

const definition = GameModuleSchema.parse(moduleData);
const bytes = (file: string) => readFileSync(new URL(file, import.meta.url));
const publishedHullBytes = (hull: PlayerHull) => bytes(`../public/game/${runtimeAssetPaths[hull.image]}`);

describe('Borg consumed presentation', () => {
  it('preserves an accepted alternate through failed Borg release, then requests Borg without a second modifier check', () => {
    const entry = createEntryController();
    entry.open('start');
    entry.selectRelease({ selection: 'dominion', shiftKey: true });
    const before = entry.getSnapshot();
    expect(entry.choose('borg')).toBe(false);
    [
      { selection: 'borg', shiftKey: false },
      { selection: 'borg', shiftKey: 1 },
      { selection: 'unsupported', shiftKey: true },
    ].forEach(request => {
      expect(entry.selectRelease(request)).toBe(false);
      expect(entry.getSnapshot()).toBe(before);
    });
    expect(entry.selectRelease({ selection: 'borg', shiftKey: true })).toBe(true);
    expect(entry.preview()).toBe(true);
    expect(entryStartRequest(entry.getSnapshot().selection, definition.starts)).toBe('borg');
    expect(entryStartRequest('borg', [{ id: 'dominion-soldier' }])).toBeNull();
    entry.return();
    expect(entry.getSnapshot()).toEqual({ route: 'start', selection: 'neutral-entry', instructionsPage: 1 });
  });
  it.skipIf(!hasRecoveryEvidence)(
    'authenticates the actual original preview and requires release34893 on every choice plane',
    () => {
      ['UI-06:borg', 'UI-07:borg'].forEach(id => {
        const plane = entryContent.planes.find(plane => plane.id === id)!;
        const svg = bytes('../recovery/ui/assets/' + plane.asset);
        expect(createHash('sha256').update(svg).digest('hex')).toBe(
          provenance.assets.find((a: HashedFile) => a.file === plane.asset)!.sha256
        );
        expect(svg.toString()).not.toMatch(/<text\b|<script\b|<foreignObject\b|href="(?!data:)/);
      });
      const svg = bytes('../recovery/ui/assets/UI-07-borg.svg').toString();
      expect(svg).toContain(bytes('../../../analysis/bm1/media/Media-128.png').toString('base64'));
      expect(svg).toContain('matrix(0.087432861328125 0 0 0.087432861328125 193.25 107.2)');
      expect(
        entryContent.planes
          .filter(p => p.id.startsWith('UI-06:'))
          .every(p => p.controls.some(c => c.scriptOffset === 34893))
      ).toBe(true);
      const changed = structuredClone(entryRaw);
      changed.starts = changed.starts.filter(s => s.key !== 'borg');
      expect(() => EntryContentSchema.parse(changed)).toThrow(/Missing supported source start/);
    }
  );
  it.skipIf(!hasRecoveryEvidence)(
    'retains the huge original spatial actor in travel/death without borrowing tiny preview geometry',
    () => {
      // Travel and death share one hull registration (player-hull-art), painted
      // under their recorded Symbol2 parents; the published sprite is Media128.
      const cube = playerHull(44)!;
      expect(cube).toEqual({
        definitionId: 44,
        image: 'assets/borg-entity-44.png',
        width: 403,
        height: 396,
        matrix: [1.289520263671875, 0, 0, 1.289520263671875, -261.45, -244.95],
        playerScale: 0.5,
      });
      expect(publishedHullBytes(cube).equals(bytes('../../../analysis/bm1/media/Media-128.png'))).toBe(true);
      expect(travelContent.shipPose.parent).toEqual(terminalContent.death[0]!.parent);
      const width = ((403 * 84510) / 65536) * 0.5,
        height = ((396 * 84510) / 65536) * 0.5;
      expect(playerActorScale(0.5, 2)).toBe(0.25);
      expect(playerActorScale(undefined, 2)).toBe(0.5);
      const wrong = structuredClone(hullRaw);
      wrong.hulls.find(h => h.definitionId === 44)!.playerScale = 1;
      expect(() => PlayerHullArtSchema.parse(wrong)).toThrow(/outer scale/);
      const scale = repairScale(width, height);
      expect(scale.x * (repairContent.bounds.right - repairContent.bounds.left)).toBeCloseTo((width + height) / 2);
      expect(scale.y * (repairContent.bounds.bottom - repairContent.bounds.top)).toBeCloseTo((width + height) / 2);
    }
  );
  it('projects fresh shields100/max5000 and oversized source fuel mask without altering resources or inventing Vex contacts', () => {
    const hud = {
      playerDefinitionId: 44,
      systemId: 34,
      hull: 5000,
      shields: 100,
      energy: 5000,
      weaponDefinitionId: 5,
      cooldownRemainingFrames: 0,
      shotSequence: 0,
      resources: { latinum: 999999, deuranium: 999999, antimatter: 50 },
      cargoUsed: 0,
      speedPerFrame: 0,
      flightMode: 'impulse',
      positionX: 0,
      positionY: 0,
      zoom: 1,
      noticeCode: null,
      noticeMessage: null,
      noticeSequence: null,
      repairing: false,
    } satisfies GameHudView;
    const model = createHudReadModel(hud, definition);
    expect(model.gauges.energybar).toEqual({ label: 'Energy', current: 5000, maximum: 5000 });
    expect(model.gauges.cargobar.maximum).toBe(1000);
    expect(model.masks.shieldsbar).toBe(98);
    expect(model.resources).toContain('2000 days of fuel.');
    expect(model.masks.fuelbar).toBeCloseTo(-233.33333333333337);
    const contact = createContactReadModel(
      {
        kind: 'planet',
        id: 'planet-34',
        systemId: 34,
        relativeX: 0,
        relativeY: 0,
        strength: null,
        populationBillions: 0,
      },
      definition
    );
    expect(contact.asset).toBe('contact-planet-34.svg');
    expect(contact.texts.commname).toBe('Vex');
    const system = definition.systems.find(s => s.id === 34)!;
    expect(system.stations).toEqual([]);
    expect(system.planet.offeredEntityDefinitionIds).toEqual([null, null, null, null, null, null]);
    const target = {
      kind: 'npc-ship' as const,
      raceId: null,
      displayName: null,
      alert: 'peaceful' as const,
      targetsPlayer: false,
      id: 'external-cube',
      definitionId: 44,
      systemId: 34,
      relativeX: 0,
      relativeY: 0,
      hull: 5000,
      shields: 100,
    };
    expect(createTacticalReadModel(target, definition)).toMatchObject({
      asset: 'target-pic-44.svg',
      label: 'Borg Cube',
    });
    expect(createContactReadModel(target, definition).texts).toEqual({ shipclass: 'Borg Cube' });
  });
});
