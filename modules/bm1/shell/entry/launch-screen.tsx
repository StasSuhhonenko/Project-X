/** A browser addition before the intro. Many browsers keep sound off until the
 * player clicks or presses a key; this screen asks for that input so the intro
 * music can start together with the intro text. It is drawn with original art:
 * the title, the gameplay star symbols and the Engage button from the ship
 * preview screen. */
import { useId } from 'react';
import { SourceControl } from '../source-control';
import { entryAsset, entryPlane } from './entry-content';
import { LAUNCH_STAR_TILE, launchStars } from './launch-stars';
import { startupContent } from './startup-content';
import { selectStartupView } from './startup-sequence';

/** The title is held where both of its copies are fully faded in (source
 * frame 48). */
const TITLE_FRAME = 48;
const titles = selectStartupView({
  phase: 'title',
  elapsedMs: ((TITLE_FRAME - startupContent.titleStartFrame) * 1000) / startupContent.fps,
  progress: 0,
  failed: false,
}).titles;

/** Engage is a button painted into the ship preview plane, so the screen shows
 * that plane clipped to the button's hit rectangle and moved below the title.
 * The control keeps its source hit shape, so pointer and keyboard focus behave
 * like every other button on the entry screens. */
const ENGAGE_SCRIPT_OFFSET = 36965;
const preview = entryPlane('UI-07:neutral-entry');
const engage = (() => {
  const control = preview.controls.find(value => value.scriptOffset === ENGAGE_SCRIPT_OFFSET);
  if (!control) throw new Error('Missing reviewed Engage control');
  return control;
})();
const corners = (engage.paths[0]!.match(/-?\d+(?:\.\d+)?(?:e[-+]?\d+)?/g) ?? []).map(Number);
const xs = corners.filter((_, index) => index % 2 === 0);
const ys = corners.filter((_, index) => index % 2 === 1);
const engageBounds = {
  x: Math.min(...xs),
  y: Math.min(...ys),
  width: Math.max(...xs) - Math.min(...xs),
  height: Math.max(...ys) - Math.min(...ys),
};
/** Where the button's centre sits on the 600x450 stage: centred below the
 * title. */
const ENGAGE_CENTRE = { x: 300, y: 302 };
const engageShift = {
  x: ENGAGE_CENTRE.x - (engageBounds.x + engageBounds.width / 2),
  y: ENGAGE_CENTRE.y - (engageBounds.y + engageBounds.height / 2),
};

/** Only the Engage button starts the intro by pointer; Enter or Space works
 * anywhere on the screen (see the entry presentation). */
export function LaunchScreen({ onLaunch }: { readonly onLaunch: () => void }) {
  const pattern = useId();
  const clip = useId();
  return (
    <div className="bm1-startup-launch">
      <svg className="bm1-launch-stars" aria-hidden="true">
        <defs>
          <pattern id={pattern} width={LAUNCH_STAR_TILE} height={LAUNCH_STAR_TILE} patternUnits="userSpaceOnUse">
            {launchStars.map((star, index) => (
              <path
                key={index}
                d={star.path}
                fill={star.fill}
                transform={`translate(${star.x} ${star.y}) scale(${star.scale})`}
              />
            ))}
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${pattern})`} />
      </svg>
      <svg className="bm1-launch-stage" viewBox="0 0 600 450" role="group" aria-label="Start screen">
        {titles.map(title => (
          <g key={title.asset} opacity={title.alpha} aria-hidden="true">
            <image href={entryAsset(title.asset)} width="600" height="450" transform={`translate(${title.x} 0)`} />
          </g>
        ))}
        <g transform={`translate(${engageShift.x} ${engageShift.y})`}>
          <clipPath id={clip}>
            <rect {...engageBounds} />
          </clipPath>
          <image
            href={entryAsset(preview.asset)}
            width="600"
            height="450"
            clipPath={`url(#${clip})`}
            className="bm1-source-ink"
          />
          <SourceControl control={engage} label="Engage" onActivate={onLaunch} />
        </g>
      </svg>
    </div>
  );
}
