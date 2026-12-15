/** Original release-only slider. Capture tracks one press without committing a drag. */
import { useEffect, useRef, useState } from 'react';
import type { PowerAllocationIntent } from '@engine/features/power/power-state';
import type { HudControl } from '../../shell/hud/hud-content';
import { HUD_LAYOUT } from '../../shell/hud/hud-layout';
import { isKeyboardVisibleFocus } from '../../shell/source-control';

/** Source player-panel local pixels, with a 58-pixel track starting at y=46. */
export function powerPercentAt(sourceY: number): number {
  return Math.floor(100 - ((sourceY - 46) / 58) * 100);
}

/** A release must remain inside the original Hit rectangle, even under pointer capture. */
export function PowerSlider({
  control,
  channelId,
  value,
  drawnParentY,
  toStage,
  onSet,
}: {
  readonly control: HudControl;
  readonly channelId: string;
  readonly value: number;
  readonly drawnParentY: number;
  readonly toStage: (clientX: number, clientY: number) => { x: number; y: number } | null;
  readonly onSet?: ((intent: PowerAllocationIntent) => boolean) | undefined;
}) {
  const armedPointer = useRef<number | null>(null);
  const [focused, setFocused] = useState(false);
  useEffect(
    () => () => {
      armedPointer.current = null;
    },
    []
  );
  const disarm = () => {
    armedPointer.current = null;
  };
  return (
    <g
      role="slider"
      aria-label={control.label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      aria-disabled={!onSet}
      tabIndex={onSet ? 0 : -1}
      data-source-control={control.offset + 88}
      className={`bm1-source-control${focused ? ' bm1-source-focused' : ''}`}
      onPointerDown={event => {
        if (!onSet || event.button !== 0 || armedPointer.current !== null) return;
        armedPointer.current = event.pointerId;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerUp={event => {
        if (armedPointer.current !== event.pointerId) return;
        disarm();
        event.currentTarget.releasePointerCapture(event.pointerId);
        const point = toStage(event.clientX, event.clientY);
        if (!point) return;
        const artworkY = point.y - drawnParentY + HUD_LAYOUT.artworkParentY;
        if (point.x < control.left || point.x > control.right || artworkY < control.top || artworkY > control.bottom)
          return;
        onSet?.({ channelId, percent: powerPercentAt(point.y - drawnParentY) });
      }}
      onPointerCancel={disarm}
      onLostPointerCapture={disarm}
      onFocus={event => setFocused(isKeyboardVisibleFocus(event.currentTarget))}
      onBlur={() => {
        disarm();
        setFocused(false);
      }}
      onKeyDown={event => {
        if (!onSet) return;
        const changes: Record<string, number> = {
          ArrowUp: Math.min(100, value + 1),
          ArrowRight: Math.min(100, value + 1),
          ArrowDown: Math.max(0, value - 1),
          ArrowLeft: Math.max(0, value - 1),
          Home: 0,
          End: 100,
        };
        const percent = changes[event.key];
        if (!Object.hasOwn(changes, event.key) || percent === undefined) return;
        event.preventDefault();
        onSet({ channelId, percent });
      }}
    >
      <title>{control.label}</title>
      <path
        d={`M ${control.left} ${control.top} L ${control.right} ${control.top} L ${control.right} ${control.bottom} L ${control.left} ${control.bottom} Z`}
        className="bm1-source-hit"
      />
    </g>
  );
}
