/** Communication observation and original artwork and audio integrity. */
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readLocalJson } from '../../../../../tests/fixtures/local-evidence';
import { layoutHudText } from '../../../shell/hud/hud-glyphs';
import { hasRecoveryEvidence, type HashedFile } from '../../../tests/recovery-evidence';
import { communicationContent, CommunicationContentSchema } from './communication-content';
import { createCommunicationController } from './communication-controller';
import raw from './communication-data.json';

const provenance = readLocalJson('modules/bm1/recovery/ui/communication-provenance.json');

const require = createRequire(import.meta.url);
const report = (sequence: number) =>
  Object.freeze({
    sequence,
    code: 'fleet-response',
    message: 'A fleet has arrived to defend this system.',
  });
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

describe('source fleet communication observation', () => {
  it('seeds restored/travel/remounted history without opening or replaying it', () => {
    const controller = createCommunicationController(report(3));
    controller.observe(report(3), true);
    expect(controller.getSnapshot()).toMatchObject({ observed: 3, pending: null, report: null });
    controller.observe(report(2), true);
    expect(controller.getSnapshot().report).toBeNull();
    expect(createCommunicationController(report(4)).getSnapshot().report).toBeNull();
  });
  it('retains genuinely new pending reports through initial load, repeated failure and retry', () => {
    const controller = createCommunicationController(null);
    controller.observe(report(1), false);
    const pending = controller.getSnapshot();
    expect(pending).toMatchObject({ observed: 0, pending: report(1), report: null });
    controller.observe(report(1), false);
    expect(controller.getSnapshot()).toBe(pending);
    controller.close();
    expect(controller.getSnapshot()).toBe(pending);
    controller.observe(report(1), true);
    expect(controller.getSnapshot()).toMatchObject({ observed: 1, pending: null, report: report(1), scale: 0 });
    controller.advance();
    controller.observe(report(1), false);
    controller.observe(report(1), true);
    expect(controller.getSnapshot().scale).toBe(20);
  });
  it('keeps only the latest bounded pending outcome, closes locally and reopens identical later text once', () => {
    const controller = createCommunicationController(null);
    controller.observe(report(1), false);
    controller.observe(report(2), false);
    controller.observe(report(2), true);
    expect(controller.getSnapshot().report?.sequence).toBe(2);
    [20, 40, 60, 80, 100, 100].forEach(scale => {
      controller.advance();
      expect(controller.getSnapshot().scale).toBe(scale);
    });
    controller.close();
    controller.observe(report(2), true);
    expect(controller.getSnapshot().report).toBeNull();
    controller.observe(report(3), true);
    expect(controller.getSnapshot()).toMatchObject({ observed: 3, report: report(3), scale: 0 });
    expect(Object.isFrozen(controller.getSnapshot().report)).toBe(true);
  });
  it.skipIf(!hasRecoveryEvidence)(
    'authenticates source plane, geometry, event receiver, embedded bitmap, Close glyphs and exact comp3 bytes',
    () => {
      provenance.evidence.forEach((record: HashedFile) =>
        expect(hash(readFileSync(new URL(`../../../../../analysis/bm1/${record.file}`, import.meta.url)))).toBe(
          record.sha256
        )
      );
      const baseline = JSON.parse(
        readFileSync(new URL('../../../../../analysis/bm1/GAMEPLAY_BASELINE_RECOVERY.json', import.meta.url), 'utf8')
      );
      const plane = baseline.planes.find((p: { id: string }) => p.id === 'UI-16.event');
      const svg = readFileSync(
        new URL('../../../recovery/ui/communication-assets/communication-report.svg', import.meta.url)
      );
      expect(hash(svg)).toBe(provenance.files[0]!.sha256);
      expect(svg.toString()).toContain(plane.primitives.find((p: { offset: number }) => p.offset === 76212).body);
      expect(svg.toString()).toContain(
        readFileSync(new URL('../../../../../analysis/bm1/media/Media-130.png', import.meta.url)).toString('base64')
      );
      expect(raw.controls).toEqual(
        plane.interactionRegions.map((c: { offset: number; layer: number; stageBounds: object }) => ({
          offset: c.offset,
          layer: c.layer,
          ...c.stageBounds,
        }))
      );
      expect(communicationContent.field).toMatchObject({
        offset: 76096,
        variable: 'event',
        x: 167.5,
        y: 42.75,
        size: 9,
        width: 271.5,
        height: 108.25,
      });
      expect(() => layoutHudText(communicationContent.field, report(1).message)).not.toThrow();
      const cue = readFileSync(
        new URL('../../../recovery/ui/communication-assets/communication-open.wav', import.meta.url)
      );
      expect(hash(cue)).toBe(provenance.sound.sha256);
      expect(cue).toEqual(readFileSync(new URL('../../../../../analysis/bm1/media/Media-238.wav', import.meta.url)));
      expect(CommunicationContentSchema.safeParse({ ...raw, field: { ...raw.field, offset: 76097 } }).success).toBe(
        false
      );
    }
  );
  it.skipIf(!hasRecoveryEvidence)(
    'stages maintained passive ink and original cue through the module-owned helper',
    () => {
      const directory = mkdtempSync(join(tmpdir(), 'bm1-communication-'));
      try {
        expect(require('../../../recovery/ui/stage-communication.cjs').stageCommunicationAssets(directory)).toBe(
          'assets/communication-open.wav'
        );
        // Audio has one publisher; the panel stager now owns only its ink.
        const sounds = require('../../../recovery/ui/stage-sound-content.cjs').stageSoundContent(directory);
        expect(sounds.comp3).toBe('assets/audio/open-communications.wav');
        expect(hash(readFileSync(join(directory, 'communication-open.wav')))).toBe(provenance.sound.sha256);
        expect(hash(readFileSync(join(directory, 'communication', 'communication-report.svg')))).toBe(
          provenance.files[0]!.sha256
        );
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    }
  );
});
