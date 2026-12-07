import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
/** Source-bound geometry and animation behavior; browser checks own actual ink. */
import { describe, expect, it } from 'vitest';
import { createGameModule } from '@engine/content/game-module';
import { PixiSpatialConfigurationSchema } from '@engine/rendering/pixi/configuration';
import { readLocalJson } from '../../../../tests/fixtures/local-evidence';
import { withPixi } from '../../../../tests/fixtures/pixi-definition';
import { canHailPlanet } from '../../features/contact/ui/contact-eligibility';
import { createArrivalStarHistory } from '../../features/travel/ui/arrival-star-history';
import { TRAVEL_DEPARTURE_DURATION_MS } from '../../features/travel/ui/travel-content';
import { departureTween } from '../../features/travel/ui/travel-read-model';
import moduleData from '../../public/game/module.json';
import spatialData from '../../public/game/spatial.json';
import { rules } from '../../rules';
import { hasRecoveryEvidence, type HashedFile } from '../../tests/recovery-evidence';
import { layoutHudText } from '../hud/hud-glyphs';
import { minimapMarker, minimapPoint } from './minimap-model';
import { backgroundFile, viewportContent, ViewportContentSchema } from './viewport-content';
import raw from './viewport-data.json';

const provenance = readLocalJson('modules/bm1/recovery/ui/viewport-provenance.json');

const spatial = PixiSpatialConfigurationSchema.parse(spatialData);

const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

describe('original viewport fidelity', () => {
  it.skipIf(!hasRecoveryEvidence)('moves arrival streaks between source ticks with repeatable ordered respawns', () => {
    const one = createArrivalStarHistory(),
      many = createArrivalStarHistory();
    const start = one.sample(0),
      moved = one.sample(25);
    expect(moved[0]!.x).toBeGreaterThan(start[0]!.x);
    Array.from({ length: 201 }, (_, index) => index * 10).forEach(time => many.sample(time));
    expect(one.sample(2000)).toEqual(many.sample(2000));
    expect(one.sample(2000).some((star, index) => star.y !== viewportContent.arrivalStars[index]!.y)).toBe(true);
    expect(viewportContent.arrivalStars.filter(star => !star.wrap)).toHaveLength(1);
    expect(() => one.sample(-1)).toThrow();
    expect(viewportContent.sun.parallax).toBe(1 / 20);
    const panel = readFileSync(
      new URL('../../recovery/ui/viewport-assets/viewport-arrival-panel.svg', import.meta.url),
      'utf8'
    );
    expect(panel).not.toContain('Page 1:13469');
  });
  it('requires the original displayed planet/player overlap for a planet hail', () => {
    const definition = withPixi(createGameModule(moduleData, rules).definition);
    const player = {
      x: 298.6,
      y: 195.5,
      width: 20,
      height: 20,
      boundsWidth: 20,
      boundsHeight: 20,
      headingDegrees: 0,
      zoom: 1,
    };
    const contact = {
      kind: 'planet' as const,
      id: 'entity-2',
      systemId: 1,
      relativeX: 0,
      relativeY: 0,
      strength: 100,
      populationBillions: 7,
    };
    expect(canHailPlanet(contact, player, definition)).toBe(true);
    expect(canHailPlanet({ ...contact, relativeX: 10000 }, player, definition)).toBe(false);
  });
  it('retains every compiled warp sample and interpolates continuously within a character only', () => {
    viewportContent.warp.forEach((sample, index) => {
      const pose = departureTween(((index + 0.000001) * 1000) / 13)!;
      expect(pose.frame).toBe(sample.frame);
      expect(pose.matrix.a).toBeCloseTo(sample.matrix.a, 5);
      expect(pose.alpha).toBeCloseTo(sample.alpha, 5);
    });
    const a = departureTween(100)!;
    const b = departureTween(110)!;
    expect(a.kind).toBe('ship');
    expect(b.kind).toBe('ship');
    expect(b.matrix.d).toBeGreaterThan(a.matrix.d);
    expect(b.matrix.ty).toBeLessThan(a.matrix.ty);
    expect(departureTween((7.9 * 1000) / 13)?.kind).toBe('ship');
    expect(departureTween((8 * 1000) / 13)?.kind).toBe('flash');
    expect(departureTween((12.5 * 1000) / 13)?.alpha).toBe(1);
    expect(departureTween((16.5 * 1000) / 13)!.alpha).toBeLessThan(0.4);
    expect(departureTween(TRAVEL_DEPARTURE_DURATION_MS)).toBeNull();
    expect(departureTween(NaN)).toBeNull();
  });
  it('uses source system ranges and clamps only planet minimap markers at each edge', () => {
    expect([1, 19, 20, 39, 40, 49, 50, 52].map(backgroundFile)).toEqual([
      'viewport-background-2.svg',
      'viewport-background-2.svg',
      'viewport-background-3.svg',
      'viewport-background-3.svg',
      'viewport-background-4.svg',
      'viewport-background-4.svg',
      'viewport-background-5.svg',
      'viewport-background-5.svg',
    ]);
    expect(minimapPoint(544, 403)).toEqual({ x: 544, y: 403 });
    expect(
      minimapMarker({ id: 'entity-2', kind: 'planet', relativeX: 0, relativeY: 0, selected: false }, -10000, 10000)
    ).toEqual({ x: 494, y: 440, frame: 4 });
    expect(
      minimapMarker({ id: 'entity-2', kind: 'planet', relativeX: 0, relativeY: 0, selected: false }, 10000, -10000)
    ).toEqual({ x: 590, y: 372, frame: 3 });
  });
  it.skipIf(!hasRecoveryEvidence)(
    'authenticates passive viewport art and the existing correct circular Spacedock bitmap',
    () => {
      provenance.files.forEach((record: HashedFile) => {
        const bytes = readFileSync(new URL(`../../recovery/ui/viewport-assets/${record.file}`, import.meta.url));
        expect(hash(bytes)).toBe(record.sha256);
        expect(bytes.toString()).not.toMatch(/<script|<foreignObject/);
      });
      const dock = spatial.visuals.entities.find(visual => visual.entityDefinitionId === 70)!;
      expect(hash(readFileSync(new URL(`../../public/game/${dock.image}`, import.meta.url)))).toBe(
        hash(readFileSync(new URL('../../../../analysis/bm1/media/Media-354.png', import.meta.url)))
      );
      expect(dock.nativeSize).toEqual({ width: 196, height: 191 });
      expect(hash(readFileSync(new URL('./viewport-data.json', import.meta.url)))).toBe(provenance.dataSha256);
    }
  );
  it('uses recovered bold right-aligned resource glyphs and rejects missing tween frames', () => {
    viewportContent.fields.forEach(({ field }) => {
      const short = layoutHudText(field, '5', viewportContent.font);
      const long = layoutHudText(field, '1500', viewportContent.font);
      expect(short[0]!.x).toBeGreaterThan(long[0]!.x);
    });
    expect(() => ViewportContentSchema.parse({ ...raw, warp: raw.warp.slice(1) })).toThrow();
    expect(Object.isFrozen(viewportContent.warp[0]!.matrix)).toBe(true);
  });
});
