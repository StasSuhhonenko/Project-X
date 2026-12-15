/** Paints one source HUD plane. Geometry, mask transforms, glyph order and Hit
 * ownership stay together; scene attachment commands remain with composition. */
import type { ReactNode } from 'react';
import { useRef } from 'react';
import type { EquipmentIntent } from '@engine/simulation/features/equipment';
import { defaultPowerAllocation } from '../../features/power/power-allocation';
import { PowerSlider } from '../../features/power/power-slider';
import { SourceIdentityText } from '../entry/editable-source-input';
import { insigniaInstances, RaceInsignia } from '../insignia/race-insignia';
import type { GameplayPresentationProps } from '../presentation-contract';
import { SourceControl } from '../source-control';
import { hudAsset, type HudAction, type hudContent } from './hud-content';
import type { createHudController } from './hud-controller';
import { HudGlyphField } from './hud-glyphs';
import { HUD_LAYOUT } from './hud-layout';
import type { createHudReadModel } from './hud-read-model';
import { TECHNOLOGY_SLOT_DEPTH, TechnologySlots } from './technology-slots';

export function HudArtwork({
  plane,
  raceId = null,
  drawnParentY,
  model,
  texts,
  hud,
  controller,
  onActivate,
  equipmentSlot,
  cargoHints = [],
  fleetSlot,
  fleetAvailable = false,
  constructionAvailable = false,
  fleetHealthCover = 100,
  technologyWeaponIds = [],
  technologyDropIntents = [],
  technologyNames = [],
  onTechnologyCommand,
  onDumpCargo,
  powerAllocation,
  onSetPowerAllocation,
}: {
  /** Owned technologies in acquisition order; painted only by UI-12's slots. */
  readonly technologyWeaponIds?: readonly (number | null)[];
  readonly technologyDropIntents?: readonly (EquipmentIntent | null)[];
  readonly technologyNames?: readonly string[];
  readonly onTechnologyCommand?: ((intent: EquipmentIntent) => void) | undefined;
  readonly cargoHints?: readonly string[];
  readonly powerAllocation?: GameplayPresentationProps['powerAllocation'];
  readonly onSetPowerAllocation?: GameplayPresentationProps['onSetPowerAllocation'];
  readonly onDumpCargo?: (slots: readonly number[]) => void;
  readonly plane: (typeof hudContent.planes)[number];
  readonly raceId?: number | null;
  /** Display-rate parent Y (stage pixels) between the last two authored
   * frames. The whole plane, its hit regions, their culling and the rollout
   * pointer conversion follow it; the controller keeps its source thresholds. */
  readonly drawnParentY: number;
  readonly model: ReturnType<typeof createHudReadModel>;
  readonly texts: Readonly<Record<string, string>>;
  readonly hud: GameplayPresentationProps['hud'];
  readonly controller: Pick<ReturnType<typeof createHudController>, 'rollOut' | 'activate' | 'hint'>;
  readonly onActivate: (action: HudAction) => void;
  readonly equipmentSlot?: ReactNode;
  readonly fleetSlot?: ReactNode;
  readonly fleetAvailable?: boolean;
  readonly constructionAvailable?: boolean;
  readonly fleetHealthCover?: number;
}) {
  const stage = useRef<SVGSVGElement>(null);
  const rollOut = (clientX: number, clientY: number) => {
    const matrix = stage.current?.getScreenCTM();
    if (!matrix) return;
    const point = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
    // Measure from the drawn parent: the pointer leaves the plane the player
    // sees, which trails the authored parent by up to one frame mid-slide.
    controller.rollOut(point.x - HUD_LAYOUT.parentX, point.y - drawnParentY);
  };
  type PlaneControl = (typeof plane.controls)[number];
  const renderControl = (control: PlaneControl) => {
    const hint =
      control.action === 'cargo-hint'
        ? model.cargo
        : control.action === 'cargo-row-hint'
          ? (cargoHints[control.cargoSlot] ?? '')
          : control.hint;
    const actualTop = control.top + drawnParentY - HUD_LAYOUT.artworkParentY;
    const actualBottom = control.bottom + drawnParentY - HUD_LAYOUT.artworkParentY;
    const unavailable =
      control.action === 'unavailable' ||
      ((control.action === 'cargo-dump' || control.action === 'cargo-dump-all') && !onDumpCargo) ||
      (control.action === 'build' && !constructionAvailable) ||
      ((control.action === 'fleet' || control.action.startsWith('fleet-')) && !fleetAvailable) ||
      (control.action === 'map' && (hud.repairing || hud.systemId > 50));
    if (actualTop >= HUD_LAYOUT.stageHeight || actualBottom <= 0) return null;
    const paths = [
      `M ${control.left} ${control.top} L ${control.right} ${control.top} L ${control.right} ${control.bottom} L ${control.left} ${control.bottom} Z`,
    ];
    if (control.action.startsWith('power-')) {
      const channelId = control.action.slice(6);
      return (
        <PowerSlider
          key={control.offset}
          control={control}
          channelId={channelId}
          value={(powerAllocation ?? defaultPowerAllocation)[channelId]!}
          drawnParentY={drawnParentY}
          onSet={onSetPowerAllocation}
          toStage={(x, y) => {
            const matrix = stage.current?.getScreenCTM();
            if (!matrix) return null;
            return new DOMPoint(x, y).matrixTransform(matrix.inverse());
          }}
        />
      );
    }
    if (control.action === 'rollover')
      return (
        <g
          key={control.offset}
          onPointerEnter={() => controller.activate('rollover')}
          onPointerLeave={event => rollOut(event.clientX, event.clientY)}
        >
          <SourceControl
            control={{ scriptOffset: control.offset + 88, name: '', depth: control.layer, paths, artwork: null }}
            label="Open player panel"
            onActivate={() => {
              controller.activate('rollover');
            }}
          />
        </g>
      );
    return (
      <g
        key={control.offset}
        onPointerEnter={() => controller.hint(hint)}
        onPointerLeave={() => controller.hint('')}
        onFocus={() => controller.hint(hint)}
        onBlur={() => controller.hint('')}
      >
        <SourceControl
          control={{ scriptOffset: control.offset + 88, name: '', depth: control.layer, paths, artwork: null }}
          label={control.label}
          disabled={unavailable}
          onActivate={() => {
            if (unavailable) return;
            if (control.action === 'cargo-dump') {
              onDumpCargo?.([control.cargoSlot]);
              return;
            }
            if (control.action === 'cargo-dump-all') {
              onDumpCargo?.(Array.from({ length: 10 }, (_, slot) => slot));
              return;
            }
            if (control.action === 'cargo-hint' || control.action === 'cargo-row-hint') return;
            onActivate(control.action);
          }}
        />
      </g>
    );
  };
  // Source depth order decides which button takes the pointer: the panel's
  // rollover button (depth 1) lies under the item1..9 selectors.
  const controlsBelowSlots = plane.controls.filter(control => control.layer < TECHNOLOGY_SLOT_DEPTH);
  const controlsAboveSlots = plane.controls.filter(control => control.layer >= TECHNOLOGY_SLOT_DEPTH);
  return (
    <svg
      ref={stage}
      className="bm1-hud-stage"
      width={HUD_LAYOUT.stageWidth}
      height={HUD_LAYOUT.stageHeight}
      viewBox={`0 0 ${HUD_LAYOUT.stageWidth} ${HUD_LAYOUT.stageHeight}`}
      aria-label="Player control panel"
      onPointerLeave={event => rollOut(event.clientX, event.clientY)}
    >
      <g transform={`translate(0 ${drawnParentY - HUD_LAYOUT.artworkParentY})`}>
        <image
          href={hudAsset(plane.asset)}
          width={HUD_LAYOUT.stageWidth}
          height={HUD_LAYOUT.stageHeight}
          className="bm1-hud-ink"
        />
        {controlsBelowSlots.map(renderControl)}
        {plane.id === 'UI-09' && (
          <g
            transform={`translate(${HUD_LAYOUT.parentX + insigniaInstances.hud.transform.tx} ${HUD_LAYOUT.artworkParentY + insigniaInstances.hud.transform.ty})`}
          >
            <RaceInsignia raceId={raceId} />
          </g>
        )}
        {/* Source item1..9 sit above the depth-4 backing, below text and controls. */}
        {plane.itemSlots && (
          <TechnologySlots
            slots={plane.itemSlots}
            technologyWeaponIds={technologyWeaponIds}
            dropIntents={technologyDropIntents}
            names={technologyNames}
            onHint={controller.hint}
            onCommand={onTechnologyCommand}
          />
        )}
        {plane.fields.map(field =>
          ['playername', 'playership'].includes(field.variable) ? (
            <SourceIdentityText key={field.offset} field={field} text={texts[field.variable] ?? ''} />
          ) : (
            <HudGlyphField key={field.offset} field={field} text={texts[field.variable] ?? ''} />
          )
        )}
        {fleetSlot}
        {plane.masks.map(mask => {
          const scale =
            mask.name === 'healthbar' ? fleetHealthCover : (model.masks[mask.name as keyof typeof model.masks] ?? 100);
          const gauge = model.gauges[mask.name as keyof typeof model.gauges];
          const [a, b, c, d, x, y] = mask.matrix;
          return (
            <path
              key={mask.offset}
              data-hud-mask={mask.name}
              data-hud-mask-percent={scale}
              d={mask.path}
              fill="black"
              {...(gauge
                ? {
                    role: 'meter',
                    'aria-label': gauge.label,
                    'aria-valuenow': gauge.current,
                    'aria-valuemax': gauge.maximum,
                    'aria-valuemin': 0,
                  }
                : {})}
              transform={
                mask.axis === 'y'
                  ? `matrix(${a} ${b} ${(c * scale) / 100} ${(d * scale) / 100} ${x} ${y})`
                  : `matrix(${(a * scale) / 100} ${(b * scale) / 100} ${c} ${d} ${x} ${y})`
              }
            />
          );
        })}
        {controlsAboveSlots.map(renderControl)}
        {equipmentSlot}
      </g>
    </svg>
  );
}
