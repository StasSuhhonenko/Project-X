/** The original vertical TextField scrollbar, with report-local line ownership. */
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { z } from 'zod';
import { HudGlyphField } from '../../../shell/hud/hud-glyphs';
import { SourceControl } from '../../../shell/source-control';
import { arrivalReportLayout, arrivalScrollbarLayout } from './arrival-report-layout';
import rawSkins from './arrival-scrollbar-data.json';
import { travelContent } from './travel-content';

const skins = z
  .object({
    up: z.array(z.string()).length(3),
    down: z.array(z.string()).length(3),
    top: z.array(z.string()).length(3),
    middle: z.array(z.string()).length(3),
    bottom: z.array(z.string()).length(3),
  })
  .strict()
  .parse(rawSkins);
const skinUrl = (body: string, height: number) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="16" height="${height}" viewBox="0 0 16 ${height}">${body}</svg>`)}`;
const arrowImages = {
  up: skins.up.map(body => skinUrl(body, 16)),
  down: skins.down.map(body => skinUrl(body, 16)),
};
const thumbImages = {
  top: skinUrl(skins.top[0]!, 2),
  middle: skinUrl(skins.middle[0]!, 12),
  bottom: skinUrl(skins.bottom[0]!, 1.95),
};

/** Mount with the journey operation as key so even identical reports start at line zero. */
export function ArrivalReport({ text, onContinue }: { readonly text: string; readonly onContinue: () => void }) {
  const [firstLine, setFirstLine] = useState(0);
  const [pressed, setPressed] = useState<'up' | 'down' | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const drag = useRef<number | null>(null);
  const trackPointer = useRef(0);
  const { maxLine, pageLines } = arrivalReportLayout(text);
  const line = Math.min(firstLine, maxLine);
  const bar = arrivalScrollbarLayout(maxLine, pageLines, line);
  const clamp = (value: number) => Math.max(0, Math.min(maxLine, value));
  const stop = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    drag.current = null;
    setPressed(null);
  };
  useEffect(() => {
    window.addEventListener('blur', stop);
    return () => {
      window.removeEventListener('blur', stop);
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, []);
  const pointerY = (event: PointerEvent<SVGSVGElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return ((event.clientY - bounds.top) * bar.height) / bounds.height;
  };
  const b = travelContent.continueBounds;
  return (
    <g
      data-arrival-first-line={line}
      onKeyDown={event => {
        event.stopPropagation();
        const amount = { ArrowUp: -1, ArrowDown: 1, PageUp: -pageLines, PageDown: pageLines }[event.key];
        if (amount === undefined) return;
        event.preventDefault();
        setFirstLine(current => clamp(current + amount));
      }}
      onKeyUp={event => event.stopPropagation()}
    >
      <HudGlyphField field={travelContent.field} text={text} font={travelContent.font} firstLine={line} />
      <svg
        x={486.9}
        y={31.95}
        width={16}
        height={bar.height}
        viewBox={`0 0 16 ${bar.height}`}
        style={{ pointerEvents: 'all', touchAction: 'none', cursor: 'default' }}
        role="scrollbar"
        aria-label="Arrival report"
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={maxLine}
        aria-valuenow={line}
        aria-disabled={maxLine === 0}
        onPointerDown={event => {
          if (event.button !== 0 || !maxLine) return;
          event.preventDefault();
          stop();
          event.currentTarget.setPointerCapture(event.pointerId);
          const y = pointerY(event);
          trackPointer.current = y;
          if (y >= bar.thumbY && y <= bar.thumbY + bar.thumbHeight) {
            drag.current = y - bar.thumbY;
            return;
          }
          const direction = y < 16 ? 'up' : y >= bar.height - 16 ? 'down' : null;
          setPressed(direction);
          const advance = () =>
            setFirstLine(current => {
              if (direction === 'up') return clamp(current - 1);
              if (direction === 'down') return clamp(current + 1);
              const thumb = arrivalScrollbarLayout(maxLine, pageLines, current);
              if (trackPointer.current < thumb.thumbY) return clamp(current - pageLines);
              if (trackPointer.current > thumb.thumbY + thumb.thumbHeight) return clamp(current + pageLines);
              return current;
            });
          const repeat = () => {
            advance();
            timer.current = setTimeout(repeat, 35);
          };
          advance();
          timer.current = setTimeout(repeat, 500);
        }}
        onPointerMove={event => {
          trackPointer.current = pointerY(event);
          if (drag.current === null) return;
          setFirstLine(clamp(Math.round(((trackPointer.current - drag.current - 16) / bar.travel) * maxLine)));
        }}
        onPointerUp={stop}
        onPointerCancel={stop}
        onLostPointerCapture={stop}
        onPointerLeave={() => {
          if (drag.current === null) stop();
        }}
      >
        <rect x={-0.025} width={16} height={bar.height} fill="rgb(204,204,204)" />
        {(['up', 'down'] as const).map(direction => (
          <image
            key={direction}
            href={arrowImages[direction][maxLine === 0 ? 2 : pressed === direction ? 1 : 0]}
            y={direction === 'up' ? 0 : bar.height - 16}
            width={16}
            height={16}
          />
        ))}
        {maxLine > 0 && (
          <g transform={`translate(0 ${bar.thumbY})`}>
            <image href={thumbImages.top} width={16} height={2} />
            <image
              href={thumbImages.middle}
              y={2}
              width={16}
              height={bar.thumbHeight - 3.95}
              preserveAspectRatio="none"
            />
            <image href={thumbImages.bottom} y={bar.thumbHeight - 1.95} width={16} height={1.95} />
          </g>
        )}
      </svg>
      {/* Only Continue is drawn. The original arrival screen also has a second
          button (Page 1:24847, handler 24935) that opens a developer page
          dumping raw station data. That page has no way back, so the game cannot
          continue from it; the port leaves the button out on purpose. */}
      <SourceControl
        control={{
          scriptOffset: 24289,
          name: '',
          depth: 6,
          artwork: null,
          paths: [`M${b.left},${b.top} H${b.right} V${b.bottom} H${b.left} Z`],
        }}
        label="Continue after arrival"
        onActivate={onContinue}
      />
    </g>
  );
}
