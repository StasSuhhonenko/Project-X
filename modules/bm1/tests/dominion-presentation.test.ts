import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameModuleSchema } from '@engine/content/schemas/game-module';
import type { GameHudView } from '@engine/ui/game-hud-view';
import { readLocalJson } from '../../../tests/fixtures/local-evidence';
import { createContactReadModel } from '../features/contact/ui/contact-read-model';
import moduleData from '../public/game/module.json';
import { playerHull } from '../shell/artwork/player-hull-art';
import { runtimeAssetPaths } from '../shell/artwork/runtime-assets';
import { entryContent, EntryContentSchema } from '../shell/entry/entry-content';
import { createEntryController, entryStartRequest } from '../shell/entry/entry-controller';
import entryRaw from '../shell/entry/entry-data.json';
import { createHudReadModel } from '../shell/hud/hud-read-model';
import { createTacticalReadModel } from '../shell/tactical/tactical-read-model';
import { hasRecoveryEvidence, type HashedFile } from './recovery-evidence';

const entryProvenance = readLocalJson('modules/bm1/recovery/ui/asset-provenance.json');

const definition = GameModuleSchema.parse(moduleData);
const bytes = (file: string) => readFileSync(new URL(file, import.meta.url));

/** Dominion entry coverage. Generic semantic release/focus/readiness contracts retain
 * their existing tests; production acceptance owns actual DOM/native dispatch. */
describe('Dominion consumed presentation', () => {
  it('guards Dominion independently, retains an accepted selection through plain Engage and resets Return to D5 identity', () => {
    const entry = createEntryController();
    entry.open('start');
    entry.choose('cardassian');
    const before = entry.getSnapshot();
    expect(entry.choose('dominion')).toBe(false);
    [
      { selection: 'dominion', shiftKey: false },
      { selection: 'dominion' },
      { selection: 'unsupported', shiftKey: true },
      { selection: 'dominion', shiftKey: true, extra: 1 },
    ].forEach(request => {
      expect(entry.selectRelease(request)).toBe(false);
      expect(entry.getSnapshot()).toBe(before);
    });
    expect(entry.selectRelease({ selection: 'dominion', shiftKey: true })).toBe(true);
    expect(entry.preview()).toBe(true);
    expect(entryStartRequest(entry.getSnapshot().selection, definition.starts)).toBe('dominion-soldier');
    expect(entryStartRequest('dominion', [{ id: 'cardassian-gul' }])).toBeNull();
    expect(entry.selectRelease({ selection: 'gul', shiftKey: true })).toBe(false);
    entry.return();
    expect(entry.getSnapshot()).toEqual({ route: 'start', selection: 'neutral-entry', instructionsPage: 1 });
  });
  it.skipIf(!hasRecoveryEvidence)(
    'requires both original glyph planes and release33627 on every supported choice plane',
    () => {
      ['UI-06:dominion', 'UI-07:dominion'].forEach(id => {
        const plane = entryContent.planes.find(plane => plane.id === id)!;
        const svg = bytes('../recovery/ui/assets/' + plane.asset);
        expect(createHash('sha256').update(svg).digest('hex')).toBe(
          entryProvenance.assets.find((a: HashedFile) => a.file === plane.asset)!.sha256
        );
        expect(svg.toString()).not.toMatch(/<text\b|<script\b|<foreignObject\b|href="(?!data:)/);
      });
      expect(bytes('../recovery/ui/assets/UI-07-dominion.svg').toString()).toContain(
        bytes('../../../analysis/bm1/media/Media-22.png').toString('base64')
      );
      expect(
        entryContent.planes
          .filter(p => p.id.startsWith('UI-06:'))
          .every(p => p.controls.some(c => c.scriptOffset === 33627))
      ).toBe(true);
      const changed = structuredClone(entryRaw);
      changed.starts = changed.starts.filter(s => s.key !== 'dominion');
      expect(() => EntryContentSchema.parse(changed)).toThrow(/Missing supported source start/);
    }
  );
  it.skipIf(!hasRecoveryEvidence)(
    'keeps actual spatial selector registration in departure/death, distinct from preview placement',
    () => {
      // Departure and death share the flight registration (player-hull-art); the
      // published sprite is the original Media22 bitmap.
      const fighter = playerHull(30)!;
      expect(fighter).toMatchObject({
        width: 56,
        height: 46,
        matrix: [0.7173919677734375, 0, 0, 0.7173919677734375, -21.55, -16],
      });
      expect(fighter.playerScale).toBeUndefined();
      expect(
        bytes(`../public/game/${runtimeAssetPaths[fighter.image]}`).equals(
          bytes('../../../analysis/bm1/media/Media-22.png')
        )
      ).toBe(true);
      expect(bytes('../recovery/ui/assets/UI-07-dominion.svg').toString()).not.toContain(
        'matrix(0.7173919677734375 0 0 0.7173919677734375 -21.55 -16)'
      );
    }
  );
  it('uses fresh S100/E150 and actual capacities, Blender contacts/offers and distinct Fighter target artwork', () => {
    const hud = {
      playerDefinitionId: 30,
      systemId: 29,
      hull: 150,
      shields: 100,
      energy: 150,
      weaponDefinitionId: 2,
      cooldownRemainingFrames: 0,
      shotSequence: 0,
      resources: { latinum: 10000, deuranium: 500, antimatter: 15 },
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
    expect(model.gauges.energybar).toEqual({ label: 'Energy', current: 150, maximum: 150 });
    expect(model.gauges.cargobar.maximum).toBe(30);
    expect(model.masks.shieldsbar).toBe(50);
    expect(model.resources).toContain('90 days of fuel.');
    const contact = createContactReadModel(
      {
        kind: 'planet',
        id: 'planet-29',
        systemId: 29,
        relativeX: 0,
        relativeY: 0,
        strength: null,
        populationBillions: 0,
      },
      definition
    );
    expect(contact.asset).toBe('contact-planet-29.svg');
    expect(contact.texts.commname).toBe('Blender');
    const system = definition.systems.find(s => s.id === 29)!;
    expect(system.stations).toEqual([]);
    expect(system.planet.offeredEntityDefinitionIds).toEqual([30, 48, null, null, null, null]);
    const target = {
      kind: 'npc-ship' as const,
      raceId: null,
      displayName: null,
      alert: 'peaceful' as const,
      targetsPlayer: false,
      id: 'external-fighter',
      definitionId: 30,
      systemId: 29,
      relativeX: 0,
      relativeY: 0,
      hull: 150,
      shields: 100,
    };
    expect(createTacticalReadModel(target, definition)).toMatchObject({
      asset: 'target-pic-30.svg',
      label: "Jem'Hadar Fighter",
    });
    expect(createContactReadModel(target, definition).texts).toEqual({ shipclass: "Jem'Hadar Fighter" });
  });
});
