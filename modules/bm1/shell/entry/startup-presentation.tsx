/** Source planes remain passive images; React owns timing and skip input. */
import { SourceControl } from '../source-control';
import { entryAsset } from './entry-content';
import { LaunchScreen } from './launch-screen';
import { startupContent } from './startup-content';
import { selectStartupView, type StartupSequence } from './startup-sequence';

const bounds = startupContent.skip.bounds;
const skipControl = {
  name: '',
  depth: 5,
  artwork: null,
  scriptOffset: startupContent.skip.scriptOffset,
  paths: [
    `M ${bounds.left} ${bounds.top} L ${bounds.right} ${bounds.top} L ${bounds.right} ${bounds.bottom} L ${bounds.left} ${bounds.bottom} Z`,
  ],
};

export function StartupPresentation({ sequence }: { readonly sequence: StartupSequence }) {
  const view = selectStartupView(sequence.getSnapshot());
  const image = (file: string, extra = {}) => <image href={entryAsset(file)} width="600" height="450" {...extra} />;
  if (view.phase === 'launch') return <LaunchScreen onLaunch={() => sequence.launch()} />;
  if (view.phase === 'preloader')
    return (
      <div
        className="bm1-startup-preloader"
        role="status"
        aria-label="Downloading entry artwork"
        dangerouslySetInnerHTML={{ __html: view.preloaderSvg }}
      />
    );
  if (view.phase === 'menu' || view.phase === 'menu-fade') return null;
  return (
    <>
      <svg className="bm1-stage" viewBox="0 0 600 450" width="600" height="450" aria-label={`${view.phase} screen`}>
        {view.phase === 'intro' && (
          <>
            {view.slide && image(view.slide, { opacity: view.slideAlpha })}
            <defs>
              <mask
                id="bm1-intro-text"
                x="0"
                y="0"
                width="600"
                height="450"
                maskUnits="userSpaceOnUse"
                style={{ maskType: 'alpha' }}
              >
                <image
                  href={entryAsset('startup-text.svg')}
                  x="0"
                  y="-1100"
                  width="600"
                  height="1550"
                  transform={`translate(0 ${view.introY})`}
                />
              </mask>
            </defs>
            {image('startup-fade.svg', { mask: 'url(#bm1-intro-text)' })}
            {image('startup-skip.svg', { className: 'bm1-source-ink' })}
            <SourceControl control={skipControl} label="Skip intro" onActivate={() => sequence.skip()} />
          </>
        )}
        {view.phase === 'title' &&
          view.titles.map(title => (
            <g key={title.asset} opacity={title.alpha}>
              {image(title.asset, { transform: `translate(${title.x} 0)` })}
            </g>
          ))}
        {view.phase === 'loading' && image(view.loading.asset)}
      </svg>
      {view.phase === 'loading' && !view.failed && (
        <p className="bm1-startup-status" role="status">
          {view.loading.text}
        </p>
      )}
    </>
  );
}
