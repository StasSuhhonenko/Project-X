/** UI-27 presentation behavior and the authenticated maintained asset boundary. */
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { readLocalJson } from '../../../../../tests/fixtures/local-evidence';
import { hasRecoveryEvidence, type HashedFile } from '../../../tests/recovery-evidence';
import { repairContent, RepairContentSchema } from './repair-content';
import { createRepairController, RepairClockSchema, repairPose, repairScale } from './repair-controller';
import raw from './repair-data.json';
import { RepairPresentation } from './repair-presentation';

const provenance = readLocalJson('modules/bm1/recovery/ui/repair-provenance.json');

const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const require = createRequire(import.meta.url);

describe('source repair presentation', () => {
  it('holds exact keyposes on all 27 frames, stops without publication, resets and isolates sessions', () => {
    const clock = createRepairController();
    const expected = [1, 1, 1, 1, 5, 6, 6, 6, 6, 6, 11, 12, 12, 12, 12, 12, 17, 18, 18, 18, 18, 22, 23, 23, 23, 23, 27];
    expected.forEach(pose => {
      expect(repairPose(clock.getSnapshot().frame).frame).toBe(pose);
      clock.advance();
    });
    const stopped = vi.fn();
    const unsubscribe = clock.subscribe(stopped);
    clock.advance();
    expect(stopped).not.toHaveBeenCalled();
    unsubscribe();
    clock.reset();
    expect(clock.getSnapshot().frame).toBe(1);
    const resetPublication = vi.fn();
    const unsubscribeReset = clock.subscribe(resetPublication);
    clock.reset();
    expect(resetPublication).not.toHaveBeenCalled();
    unsubscribeReset();
    expect(Object.isFrozen(clock.getSnapshot())).toBe(true);
    expect(() => Object.assign(clock.getSnapshot(), { frame: 99 })).toThrow(TypeError);
    clock.advance();
    expect(Object.isFrozen(clock.getSnapshot())).toBe(true);
    expect(() => Object.assign(clock.getSnapshot(), { frame: 99 })).toThrow(TypeError);
    expect(() => RepairClockSchema.parse({ frame: 28 })).toThrow();
    expect(() => RepairClockSchema.parse({ frame: 1.5 })).toThrow();
    expect(createRepairController().getSnapshot().frame).toBe(1);
    expect(() => repairPose(0)).toThrow();
    expect(() => repairPose(1.5)).toThrow();
  });
  it('uses average rotated player dimensions and the authenticated initial-frame envelope', () => {
    const scale = repairScale(40, 80);
    expect(scale.x * (repairContent.bounds.right - repairContent.bounds.left)).toBeCloseTo(60);
    expect(scale.y * (repairContent.bounds.bottom - repairContent.bounds.top)).toBeCloseTo(60);
    expect(repairScale(20, 40).x).toBe(scale.x / 2);
    expect(() => repairScale(NaN, 40)).toThrow();
    expect(() => repairScale(0, 40)).toThrow();
  });
  it('does not recreate removed slice repair buttons outside the source attachment', () => {
    const props = {
      repair: { repairing: false, hull: 10, shields: 20, cost: 25, resourceId: 'latinum' },
      playerSpatial: {
        x: 300,
        y: 225,
        width: 40,
        height: 80,
        boundsWidth: 40,
        boundsHeight: 80,
        headingDegrees: 0,
        zoom: 1,
      },
      available: true,
      framesPerSecond: 13,
      overlay: null,
      onBeginRepair: vi.fn(),
      onCancelRepair: vi.fn(),
    };
    expect(renderToStaticMarkup(createElement(RepairPresentation, props))).toBe('');
    const active = renderToStaticMarkup(
      createElement(RepairPresentation, {
        ...props,
        repair: { ...props.repair, repairing: true, cost: null, resourceId: null },
      })
    );
    expect(active).toBe('');
    expect(renderToStaticMarkup(createElement(RepairPresentation, { ...props, available: false }))).toBe('');
    expect(
      renderToStaticMarkup(
        createElement(RepairPresentation, { ...props, repair: { ...props.repair, cost: null, resourceId: null } })
      )
    ).toBe('');
  });
  it.skipIf(!hasRecoveryEvidence)(
    'authenticates every preserved keypose body, exact Cancel registration, bitmap and evidence',
    () => {
      const baselineBytes = readFileSync(
        new URL('../../../../../analysis/bm1/GAMEPLAY_BASELINE_RECOVERY.json', import.meta.url)
      );
      const recoveryBytes = readFileSync(
        new URL('../../../../../analysis/bm1/REPAIR_ARTWORK_RECOVERY.json', import.meta.url)
      );
      const baseline = JSON.parse(baselineBytes.toString());
      expect(hash(baselineBytes)).toBe(provenance.baselineSha256);
      expect(hash(recoveryBytes)).toBe(provenance.recoverySha256);
      const source = JSON.parse(recoveryBytes.toString());
      const points: { x: number; y: number }[] = [];
      source.poses[0].layers.forEach((layer: (typeof source.poses)[number]['layers'][number]) => {
        if (layer.arm) {
          const b = source.children.find(
            (child: (typeof source.children)[number]) => child.libraryReference === layer.arm.libraryReference
          ).bitmap;
          const m = layer.arm.matrix;
          [0, b.width].forEach(x =>
            [0, b.height].forEach(y =>
              points.push({ x: m.a * (b.matrix.tx + x) + m.tx, y: m.d * (b.matrix.ty + y) + m.ty })
            )
          );
        }
        layer.shape.edges.forEach((edge: (typeof layer.shape.edges)[number]) => {
          const radius = (layer.shape.strokes[edge.styles.stroke.index - 1]?.widthPixels ?? 0) / 2;
          [edge.from, edge.to].forEach(p => {
            points.push({ x: p.x - radius, y: p.y - radius }, { x: p.x + radius, y: p.y + radius });
          });
        });
      });
      const hit = baseline.planes.find((p: { id: string }) => p.id === 'UI-27.keypose-1').interactionRegions[0]
        .stageBounds;
      points.push({ x: hit.left - 300, y: hit.top - 225 }, { x: hit.right - 300, y: hit.bottom - 225 });
      expect(repairContent.bounds).toEqual({
        left: Math.min(...points.map(p => p.x)),
        right: Math.max(...points.map(p => p.x)),
        top: Math.min(...points.map(p => p.y)),
        bottom: Math.max(...points.map(p => p.y)),
      });
      const bitmap = readFileSync(new URL('../../../../../analysis/bm1/media/Media-245.png', import.meta.url));
      expect(hash(bitmap)).toBe(provenance.bitmapSha256);
      provenance.files.forEach((record: HashedFile & { frame: number }) => {
        const bytes = readFileSync(new URL(`../../../recovery/ui/repair-assets/${record.file}`, import.meta.url));
        expect(hash(bytes)).toBe(record.sha256);
        const plane = baseline.planes.find((p: { id: string }) => p.id === `UI-27.keypose-${record.frame}`);
        const body = plane.primitives
          .map((p: { body: string }) => p.body)
          .join('')
          .replace(/href="[^"]+"/g, `href="data:image/png;base64,${bitmap.toString('base64')}"`);
        expect(bytes.toString()).toBe(
          `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="450" viewBox="0 0 600 450">${body}</svg>`
        );
        expect(plane.interactionRegions[0].sourceAlpha).toBe(0);
        expect(plane.interactionRegions[0].stageBounds.left - 300).toBe(repairContent.cancel.left);
      });
    }
  );
  it.skipIf(!hasRecoveryEvidence)(
    'fails malformed geometry/owners and altered asset staging before publication',
    () => {
      const malformed = structuredClone(raw);
      malformed.cancel.right = malformed.cancel.left;
      expect(() => RepairContentSchema.parse(malformed)).toThrow(/bounds/);
      const owner = structuredClone(raw);
      owner.poses[0]!.frame = 2;
      expect(() => RepairContentSchema.parse(owner)).toThrow(/owners/);
      const unsafe = structuredClone(raw);
      unsafe.poses[0]!.file = '../outside.svg';
      expect(() => RepairContentSchema.parse(unsafe)).toThrow();
      const temporary = mkdtempSync(join(tmpdir(), 'bm1-repair-assets-'));
      try {
        writeFileSync(join(temporary, 'repair-1.svg'), '<svg/>');
        expect(() =>
          require('../../../recovery/ui/reviewed-assets.cjs').stageReviewedAssets(
            temporary,
            join(temporary, 'output'),
            [provenance.files[0]]
          )
        ).toThrow(/Changed reviewed asset/);
        expect(existsSync(join(temporary, 'output'))).toBe(false);
      } finally {
        rmSync(temporary, { recursive: true, force: true });
      }
    }
  );
});
