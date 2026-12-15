/** Source UI-16/UI-29 event attachment: original ink/glyphs, growth and Close/Q.
 * The parent owns observation/replacement while art loads; this view owns only
 * mounted DOM focus/listeners/clock. Host intent owns cosmetic audio lifetime. */
import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import { eventHasUiInputOwner } from '@engine/platform/keyboard/ui-input-ownership';
import { displayedStep } from '../../../shell/frame-step';
import { HudGlyphField } from '../../../shell/hud/hud-glyphs';
import { SourceControl } from '../../../shell/source-control';
import { usePresentationClock } from '../../../shell/use-presentation-clock';
import { CONTACT_LAYOUT as layout } from '../../contact/ui/contact-layout';
import { communicationAsset, communicationContent as content } from './communication-content';
import type { CommunicationController } from './communication-controller';

/** The report frame; shared with local preparation. */
export const communicationArtworkAssets = () => [communicationAsset(content.asset)];
export const communicationPresentationAssets = (_props: ComponentProps<typeof CommunicationPresentation>) =>
  communicationArtworkAssets();

export function CommunicationPresentation({
  controller,
  available,
  overlay,
  framesPerSecond,
  onPlayCue,
  inputEnabled = true,
}: {
  readonly inputEnabled?: boolean;
  readonly controller: CommunicationController;
  readonly available: boolean;
  readonly overlay: HTMLElement | null;
  readonly framesPerSecond: number;
  readonly onPlayCue: (sequence: number) => void;
}) {
  const view = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const panel = useRef<SVGSVGElement>(null);
  const returnFocus = useRef<HTMLElement | SVGElement | null>(null);
  const played = useRef(0);
  const report = view.report;
  const growing = view.scale < layout.maximumScale;
  const fraction = usePresentationClock(
    Boolean(report && available && overlay && growing),
    framesPerSecond,
    controller.advance,
    report?.sequence,
    growing
  );
  useEffect(() => {
    if (!inputEnabled) return;
    if (!report || !available || !overlay) return;
    const focused = document.activeElement;
    if (focused instanceof HTMLElement || focused instanceof SVGElement) returnFocus.current = focused;
    panel.current?.querySelector<SVGGElement>('[role="button"]')?.focus();
    if (report.code !== 'planet-scan' && played.current !== report.sequence) {
      played.current = report.sequence;
      onPlayCue(report.sequence);
    }
    const down = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.key.toLowerCase() !== 'q')
        return;
      const ownControl = event.target instanceof Element && panel.current?.contains(event.target);
      if (eventHasUiInputOwner(event) && !ownControl) return;
      event.preventDefault();
      controller.close();
    };
    window.addEventListener('keydown', down);
    return () => {
      window.removeEventListener('keydown', down);
      // Replaced contacts are disconnected. Return to the stable stage rather
      // than focusing their former browser opener under the next attachment.
      const target = returnFocus.current;
      if (target?.isConnected && !target.closest('[data-contact-kind], [data-communication-sequence]')) target.focus();
      else (overlay.closest('.bm1-game-stage') as HTMLElement | null)?.focus();
    };
  }, [inputEnabled, report, available, overlay, controller, framesPerSecond, onPlayCue]);
  if (!report || !available || !overlay) return null;
  // The report and Close hit regions share the drawn clip transform.
  const displayedScale = displayedStep(view.scale, layout.maximumScale, layout.growthPerFrame, fraction);
  return createPortal(
    <svg
      ref={panel}
      className="bm1-hud-stage bm1-contact-stage"
      width={layout.stageWidth}
      height={layout.stageHeight}
      viewBox={`0 0 ${layout.stageWidth} ${layout.stageHeight}`}
      aria-label="Fleet communication"
      data-communication-sequence={report.sequence}
      data-communication-scale={view.scale}
    >
      <g
        transform={`translate(${layout.parentX} ${layout.parentY}) scale(${displayedScale / layout.maximumScale}) translate(${-layout.parentX} ${-layout.parentY})`}
      >
        {content.controls
          .filter(c => c.layer === 1)
          .map(c => (
            <rect
              key={c.offset}
              x={c.left}
              y={c.top}
              width={c.right - c.left}
              height={c.bottom - c.top}
              fill="transparent"
              className="bm1-contact-blocker"
            />
          ))}
        <image href={communicationAsset(content.asset)} width={layout.stageWidth} height={layout.stageHeight} />
        <HudGlyphField field={content.field} text={report.message} />
        {content.controls
          .filter(c => c.layer !== 1)
          .map(c => (
            <SourceControl
              key={c.offset}
              control={{
                scriptOffset: c.offset + 88,
                name: '',
                depth: c.layer,
                artwork: null,
                paths: [`M${c.left},${c.top} H${c.right} V${c.bottom} H${c.left} Z`],
              }}
              label="Close fleet communication"
              onActivate={controller.close}
            />
          ))}
      </g>
    </svg>,
    overlay
  );
}
