/** Meaningful UI-21 boundaries: time cannot commit travel, factual reports do
 * not invent world evolution, and only authenticated maintained art stages. */
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readLocalJson } from '../../../../../tests/fixtures/local-evidence';
import { layoutHudText } from '../../../shell/hud/hud-glyphs';
import { hasRecoveryEvidence, type HashedFile } from '../../../tests/recovery-evidence';
import { TRAVEL_DEPARTURE_DURATION_MS, travelContent, TravelContentSchema } from './travel-content';
import raw from './travel-data.json';
import { departureTween, travelReport, type TravelFacts } from './travel-read-model';

const provenance = readLocalJson('modules/bm1/recovery/ui/travel-provenance.json');

const require = createRequire(import.meta.url);
const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
describe('source travel presentation', () => {
  it('samples departure frames from success3 through20 then removes, without death21', () => {
    Array.from({ length: 18 }).forEach((_, index) => {
      const state = departureTween(((index + 0.01) * 1000) / 13)!;
      expect(state.frame).toBe(index + 3);
    });
    expect(departureTween(TRAVEL_DEPARTURE_DURATION_MS)).toBeNull();
    expect(departureTween(TRAVEL_DEPARTURE_DURATION_MS * 2)).toBeNull();
    expect(departureTween(NaN)).toBeNull();
    expect(departureTween(-100)?.frame).toBe(3);
  });
  it('paints actual unrounded source days, committed date and debit without invented reports', () => {
    const trip: TravelFacts = {
      operationId: 1,
      departureStartedAtMs: 0,
      originSystemId: 12,
      destinationSystemId: 1,
      playerDefinitionId: 25,
      originSpatial: {
        x: 298.6,
        y: 195.5,
        headingDegrees: 90,
        zoom: 2,
        width: 10,
        height: 20,
        boundsWidth: 20,
        boundsHeight: 10,
      },
      durationDays: 31.9,
      advanceDays: 31,
      fuelResourceId: 'antimatter',
      fuelUnits: 3,
      arrivalDate: { major: 2903, minor: 34 },
    };
    const report = travelReport(trip);
    expect(report).toBe(
      '31.9 days have passed. The current stardate is now 2903.34.\n\nYour ship has consumed 3 tons of antimatter'
    );
    expect(layoutHudText(travelContent.field, report, travelContent.font).length).toBeGreaterThan(100);
    expect(() => layoutHudText(travelContent.field, '\u{1f680}', travelContent.font)).toThrow('glyph unavailable');
    expect(trip.advanceDays).toBe(31);
  });
  it('rejects altered keyframe, receiver and continuation contracts and freezes data', () => {
    expect(() =>
      TravelContentSchema.parse({ ...raw, poses: raw.poses.map((p, i) => (i ? p : { ...p, frame: 21 })) })
    ).toThrow();
    expect(() => TravelContentSchema.parse({ ...raw, field: { ...raw.field, offset: 1 } })).toThrow();
    expect(() => TravelContentSchema.parse({ ...raw, continueBounds: { ...raw.continueBounds, left: 0 } })).toThrow();
    expect(Object.isFrozen(travelContent.font.glyphs[0])).toBe(true);
    expect(Object.isFrozen(travelContent.poses)).toBe(true);
    // Ship-kind samples paint the selected hull under the frame3 player parent.
    expect(travelContent.shipPose).toEqual({ frame: 3, parent: [1, 0, 0, 1, 300, 225] });
    expect(() =>
      TravelContentSchema.parse({ ...raw, shipPose: { ...raw.shipPose, parent: [1, 0, 0, 1, 0, 0] } })
    ).toThrow();
    expect(Object.isFrozen(travelContent.shipPose.parent)).toBe(true);
  });
  it.skipIf(!hasRecoveryEvidence)(
    'authenticates passive ink, source Continue and disabled component before any staging write',
    () => {
      provenance.files.forEach((record: HashedFile) => {
        const bytes = readFileSync(new URL(`../../../recovery/ui/travel-assets/${record.file}`, import.meta.url));
        expect(hash(bytes)).toBe(record.sha256);
        expect(bytes.toString()).not.toMatch(/<text\b|<script\b|<foreignObject\b/);
      });
      const arrival = readFileSync(
        new URL('../../../recovery/ui/travel-assets/travel-arrival.svg', import.meta.url),
        'utf8'
      );
      expect(arrival).toContain('data-declared-component="FScrollBar"');
      expect(arrival).toContain('Page 1:24201');
      const { stageReviewedAssets } = require('../../../recovery/ui/reviewed-assets.cjs');
      const directory = mkdtempSync(join(tmpdir(), 'bm1-travel-'));
      try {
        writeFileSync(join(directory, 'travel-corrupt.svg'), '<svg><script/></svg>');
        const destination = join(directory, 'out');
        expect(() =>
          stageReviewedAssets(directory, destination, [
            { file: 'travel-corrupt.svg', sha256: hash('<svg><script/></svg>') },
          ])
        ).toThrow('passive');
        expect(existsSync(destination)).toBe(false);
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    }
  );
});
