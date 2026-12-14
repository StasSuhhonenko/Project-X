/** Recovered marker ink and source frame selection, without a browser/GPU. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { selectLocalRouteObjects } from '@engine/features/travel/local-routes';
import { createPresentedFrameSource, PresentedFrameSnapshotSchema } from '@engine/rendering/contracts/presented-frame';
import { worldToScreen } from '@engine/rendering/shared/world-camera';
import { selectGameHudView } from '@engine/ui/game-hud-view';
import type { SpatialOverview } from '@engine/ui/spatial-overview-view';
import { readLocalJson } from '../../../../tests/fixtures/local-evidence';
import { withPixi } from '../../../../tests/fixtures/pixi-definition';
import pack from '../../public/game/module.json';
import { rules } from '../../rules';
import { hasRecoveryEvidence } from '../../tests/recovery-evidence';
import { MinimapMarker } from './minimap-marker';
import { minimapAlpha, minimapContent, MinimapContentSchema, minimapMarker, minimapPoint } from './minimap-model';
import { ViewportPresentation } from './viewport-presentation';

const provenance = readLocalJson('modules/bm1/recovery/ui/minimap-provenance.json');

const require = createRequire(import.meta.url);
const entity: SpatialOverview[number] = {
  id: 'entity-2',
  kind: 'npc-ship',
  relativeX: 0,
  relativeY: 0,
  selected: false,
};
const planet = { ...entity, kind: 'planet' as const };
describe('original minimap markers', () => {
  it('projects the wormhole from its world position and the drawn camera/zoom with frame 10', () => {
    const data = structuredClone(pack);
    data.starts.find(row => row.id === 'earth-officer')!.player.systemId = 47;
    const game = createGameModule(data, rules);
    const store = createAppStore(game);
    store.getState().startGame('earth-officer');
    const objects = selectLocalRouteObjects(store.getState().world!, rules)!;
    const { source, publish } = createPresentedFrameSource();
    const position = objects[0]!.position;
    const definition = withPixi(game.definition);
    const hud = selectGameHudView(store.getState())!;
    const markup = () =>
      renderToStaticMarkup(
        <ViewportPresentation
          hud={hud}
          definition={definition}
          localRouteObjects={objects}
          presentedFrameSource={source}
        />
      );
    publish({ camera: { x: position.x - 100, y: position.y }, zoom: 2, relativePositions: {} });
    const screen = worldToScreen(position, { x: position.x - 100, y: position.y }, definition.viewport, 2);
    const point = minimapPoint(screen.x, screen.y);
    expect(markup()).toContain(
      'transform="translate(' +
        point.x +
        ' ' +
        point.y +
        ')" opacity="1" data-minimap-frame="10" data-minimap-entity="wormhole"'
    );
    publish({ camera: { x: position.x + 100000, y: position.y }, zoom: 1, relativePositions: {} });
    expect(markup()).not.toContain('data-minimap-entity="wormhole"');
  });
  it.each([
    [10000, 403],
    [-10000, 403],
    [544, 10000],
    [544, -10000],
  ])('clips wormhole marker off screen at %s,%s', (x, y) => {
    expect(minimapMarker({ id: 'wormhole', kind: 'local-object', selected: false }, x!, y!)).toBeNull();
  });
  it('uses drawn geometry for edge rules and committed facts for membership, styling and missing positions', () => {
    const game = createGameModule(pack, rules);
    const definition = withPixi(game.definition);
    const store = createAppStore(game);
    store.getState().startGame('earth-officer');
    const hud = selectGameHudView(store.getState())!;
    const { source, publish } = createPresentedFrameSource();
    const overview = [
      { ...entity, id: 'entity-3', targetsPlayer: true },
      { ...entity, id: 'entity-4', relativeX: 10_000 },
      { ...entity, id: 'entity-5', kind: 'station' as const },
      planet,
    ];
    const markup = () =>
      renderToStaticMarkup(
        <ViewportPresentation
          definition={definition}
          hud={hud}
          spatialOverview={overview}
          presentedFrameSource={source}
        />
      );
    expect(markup()).toContain('data-minimap-frame="1" data-minimap-entity="entity-2"');
    expect(markup()).not.toContain('data-minimap-entity="entity-4"');
    publish(
      PresentedFrameSnapshotSchema.parse({
        camera: { x: 5, y: 3 },
        zoom: 2,
        relativePositions: {
          'entity-2': { x: 50_000, y: 0 },
          'entity-3': { x: 400, y: 0 },
          'entity-4': { x: 0, y: 0 },
          'entity-6': { x: 0, y: 0 },
        },
      })
    );
    const html = markup();
    const point = (x: number) => {
      const screen = worldToScreen({ x, y: 0 }, { x: 0, y: 0 }, definition.viewport, 2);
      return minimapPoint(screen.x, screen.y);
    };
    const drawn = point(400);
    const fallback = point(0);
    expect(html).toContain('data-minimap-frame="3" data-minimap-entity="entity-2"');
    expect(html).toContain(
      `transform="translate(${drawn.x} ${drawn.y})" opacity="1" data-minimap-frame="7" data-minimap-entity="entity-3"`
    );
    expect(html).toContain('data-minimap-frame="6" data-minimap-entity="entity-4"');
    expect(html).toContain(
      `transform="translate(${fallback.x} ${fallback.y})" opacity="1" data-minimap-frame="9" data-minimap-entity="entity-5"`
    );
    expect(html).not.toContain('data-minimap-entity="entity-6"');
  });
  it.skipIf(!hasRecoveryEvidence)('authenticates all eleven frames including reserved allied/wormhole ink', () => {
    const recovered = require('../../tools/recover-bm1-minimap.cjs').recover();
    expect(recovered.frames).toEqual(minimapContent.frames);
    expect(recovered.symbolSha256).toBe(provenance.symbolSha256);
    const bytes = readFileSync(new URL('./minimap-data.json', import.meta.url));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(provenance.dataSha256);
    expect(minimapContent.frames.map(frame => [frame.fill, frame.stroke])).toEqual([
      ['none', '#3399ff'],
      ['none', '#3399ff'],
      ['none', '#3399ff'],
      ['none', '#3399ff'],
      ['none', '#3399ff'],
      ['#cccccc', 'none'],
      ['#ff0000', 'none'],
      ['#00cc33', 'none'],
      ['none', '#cccccc'],
      ['#9966ff', 'none'],
      ['none', 'none'],
    ]);
    expect(minimapContent.frames[0]!.strokeWidth).toBe(1);
    expect(minimapContent.frames[8]!.strokeWidth).toBe(1);
    expect(() => MinimapContentSchema.parse({ frames: [...minimapContent.frames].reverse() })).toThrow();
  });
  it('uses allegiance for red suppression and deployment origin for the green marker', () => {
    expect(minimapMarker(planet, 544, 403)?.frame).toBe(1);
    expect(minimapMarker(entity, 544, 403)?.frame).toBe(6);
    expect(minimapMarker({ ...entity, targetsPlayer: true }, 544, 403)?.frame).toBe(7);
    expect(minimapMarker({ ...entity, targetsPlayer: false }, 544, 403)?.frame).toBe(6);
    // createalliedship() mydist8. Government 16 never writes mydist7, so an
    // escorting fleet ship (navigation targets the player) stays green.
    expect(minimapMarker({ ...entity, governmentId: 16, targetsPlayer: true }, 544, 403)?.frame).toBe(6);
    expect(minimapMarker({ ...entity, governmentId: 17, targetsPlayer: true }, 544, 403)?.frame).toBe(7);
    expect(minimapMarker({ ...entity, governmentId: 16, fleet: 'created' }, 544, 403)?.frame).toBe(8);
    expect(minimapMarker({ ...entity, governmentId: 16, fleet: 'created', targetsPlayer: true }, 544, 403)?.frame).toBe(
      8
    );
    // A ship captured this visit keeps its ordinary blip and is never red.
    expect(
      minimapMarker({ ...entity, governmentId: 16, fleet: 'captured', targetsPlayer: true }, 544, 403)?.frame
    ).toBe(6);
    expect(minimapMarker({ ...entity, kind: 'station' }, 544, 403)?.frame).toBe(9);
    // Stations run the same brain and own a blip, so player targeting writes frame7.
    expect(minimapMarker({ ...entity, kind: 'station', targetsPlayer: true }, 544, 403)?.frame).toBe(7);
    expect(minimapMarker({ ...entity, kind: 'station', governmentId: 16, targetsPlayer: true }, 544, 403)?.frame).toBe(
      9
    );
  });
  it.each([
    [544, -10000, 2],
    [10000, 403, 3],
    [544, 10000, 4],
    [-10000, 403, 5],
    [-10000, -10000, 2],
    [10000, -10000, 3],
    [10000, 10000, 4],
    [-10000, 10000, 4],
  ])('keeps arrow precedence at (%d,%d)', (x, y, frame) => {
    const marker = minimapMarker(planet, x!, y!)!;
    expect(marker.frame).toBe(frame);
    expect(marker.x).toBeGreaterThanOrEqual(494);
    expect(marker.x).toBeLessThanOrEqual(590);
    expect(marker.y).toBeGreaterThanOrEqual(372);
    expect(marker.y).toBeLessThanOrEqual(440);
    expect(minimapMarker(entity, x!, y!)).toBeNull();
    expect(minimapMarker({ ...entity, kind: 'station' }, x!, y!)).toBeNull();
  });
  it('shows actors on the inclusive boundary and hides only outside it', () => {
    expect(minimapMarker(entity, 544 + (494 - 544) * 100, 403)?.x).toBe(494);
    expect(minimapMarker(entity, 544 + (590 - 544) * 100, 403)?.x).toBe(590);
    expect(minimapMarker(entity, 544 + (590 - 544) * 100 + 1, 403)).toBeNull();
  });
  it('blinks by20 per source frame then resets within the fifth frame; cloak always wins', () => {
    expect(Array.from({ length: 11 }, (_, frame) => minimapAlpha(true, false, frame))).toEqual([
      1, 0.8, 0.6, 0.4, 0.2, 1, 0.8, 0.6, 0.4, 0.2, 1,
    ]);
    expect(minimapAlpha(false, false, 3)).toBe(1);
    expect(minimapAlpha(true, true, 3)).toBe(0);
    expect(minimapAlpha(false, true, 0)).toBe(0);
  });
  it('renders recovered paths without selection outlines and suppresses off-scope actors', () => {
    const markup = renderToStaticMarkup(
      <MinimapMarker
        entity={{ ...entity, selected: true, targetsPlayer: true, cloaked: true }}
        x={544}
        y={403}
        framesPerSecond={13}
      />
    );
    expect(markup).toContain('data-minimap-frame="7"');
    expect(markup).toContain('opacity="0"');
    expect(markup).toContain('stroke="none"');
    expect(markup).toContain('fill="#ff0000"');
    expect(renderToStaticMarkup(<MinimapMarker entity={entity} x={10000} y={403} framesPerSecond={13} />)).toBe('');
  });
});
