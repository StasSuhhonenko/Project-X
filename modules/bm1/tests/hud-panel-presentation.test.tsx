/** UI-13 power covers and UI-12 technology slots, rendered through the real
 * HUD artwork. Compiled paint order of the static ink is guarded separately by
 * `tools/hud-panel-composition.test.cjs`; browser raster remains acceptance. */
import { isValidElement, useRef, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { GameModuleSchema } from '@engine/content/schemas/game-module';
import type { GameHudView } from '@engine/ui/game-hud-view';
import { power } from '../features/power/power-allocation';
import moduleData from '../public/game/module.json';
import { HudArtwork } from '../shell/hud/hud-artwork';
import { hudContent } from '../shell/hud/hud-content';
import { createHudController } from '../shell/hud/hud-controller';
import { createHudReadModel } from '../shell/hud/hud-read-model';

vi.mock('react', async importOriginal => {
  const react = await importOriginal<typeof import('react')>();
  return { ...react, useRef: vi.fn(react.useRef) };
});

const definition = GameModuleSchema.parse(moduleData);
const hud = {
  playerDefinitionId: 6,
  systemId: 1,
  hull: 30,
  shields: 50,
  energy: 100,
  weaponDefinitionId: 1,
  cooldownRemainingFrames: 0,
  shotSequence: 0,
  resources: { latinum: 1500, deuranium: 0, antimatter: 5 },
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
const render = (id: string, technologyWeaponIds: readonly number[] = []) => {
  const controller = createHudController();
  return renderToStaticMarkup(
    <HudArtwork
      plane={hudContent.planes.find(plane => plane.id === id)!}
      drawnParentY={controller.getSnapshot().parentY}
      model={createHudReadModel(hud, definition)}
      texts={{}}
      hud={hud}
      controller={controller}
      onActivate={() => {}}
      technologyWeaponIds={technologyWeaponIds}
    />
  );
};

describe('ship control panel presentation fixes', () => {
  it('scales the four power covers vertically to 100 - default allocation (Symbol 6:56602)', () => {
    const markup = render('UI-13');
    (['reserves', 'engines', 'weapons', 'shields'] as const).forEach(name => {
      const cover = 100 - power.channels.find(channel => channel.id === name)!.initialPercent;
      const match = markup.match(
        new RegExp(`data-hud-mask="ops${name}bar" data-hud-mask-percent="${cover}"[^>]*transform="matrix\\(([^)]+)\\)"`)
      );
      expect(match, name).not.toBeNull();
      const [a, , , d] = match![1]!.split(' ').map(Number);
      expect(a).toBe(1);
      expect(d).toBe(cover / 100);
    });
    // The cover rectangle is registered at its top edge, so it shrinks upward.
    expect(markup).toContain('d="M16.875,0 L16.875,59.75 L-16.85,59.75 L-16.85,0 L16.875,0"');
  });
  it('paints owned technologies into the UI-12 item slots in acquisition order', () => {
    const empty = render('UI-12');
    expect(empty).toContain('data-technology-slots');
    expect(empty).not.toContain('data-technology-slot=');
    const owned = render('UI-12', [21, 20]);
    expect(owned.match(/data-technology-slot="\d"/g)).toEqual(['data-technology-slot="1"', 'data-technology-slot="2"']);
    const first = hudContent.planes.find(plane => plane.id === 'UI-12')!.itemSlots![0]!;
    expect(owned).toContain(`transform="matrix(${first.matrix.join(' ')})" data-technology-slot="1"`);
    // Every configured technology has a Symbol7 icon (frame id + 105).
    definition.equipment!.technologyWeaponIds.forEach(id =>
      expect(render('UI-12', [id])).toMatch(/data-technology-slot="1"><image /)
    );
    expect(render('UI-13', [20])).not.toContain('data-technology-slots');
  });

  it('keeps the depth-1 panel rollover under the item selectors so every owned slot takes the pointer', () => {
    // SVG hit order follows document order: a later sibling wins. The source
    // rollover button (depth 1) must therefore precede the depth-3 selectors.
    const owned = render('UI-12', [20]);
    const rollover = owned.indexOf('aria-label="Open player panel"');
    const slots = owned.indexOf('data-technology-slots');
    expect(rollover).toBeGreaterThan(-1);
    expect(rollover).toBeLessThan(slots);
    // A passive technology is not droppable but still shows its name on rollover.
    expect(owned.slice(slots)).toMatch(/data-technology-slot="1">[\s\S]*aria-label="Technology 1"/);
  });

  it('measures rollout from the drawn panel, which trails the authored one mid-slide', () => {
    const rollOut = vi.fn(() => false);
    const controller = { rollOut, activate: () => true, hint: () => {} };
    // Browser pixels equal stage pixels; static calls cannot attach a ref.
    const matrix = { inverse: () => matrix };
    vi.mocked(useRef).mockReturnValueOnce({ current: { getScreenCTM: () => matrix } });
    vi.stubGlobal(
      'DOMPoint',
      class {
        constructor(
          readonly x: number,
          readonly y: number
        ) {}
        matrixTransform() {
          return this;
        }
      }
    );
    try {
      const stage = HudArtwork({
        plane: hudContent.planes.find(plane => plane.id === 'UI-13')!,
        drawnParentY: 410,
        model: createHudReadModel(hud, definition),
        texts: {},
        hud,
        controller,
        onActivate: () => {},
      });
      expect(isValidElement(stage)).toBe(true);
      const leave = (stage as ReactElement<{ onPointerLeave: (event: { clientX: number; clientY: number }) => void }>)
        .props.onPointerLeave;
      // Six pixels above the visible top: outside, although only 9 px above
      // an authored parent at 395.
      leave({ clientX: 300, clientY: 404 });
      expect(rollOut).toHaveBeenCalledExactlyOnceWith(0, -6);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
