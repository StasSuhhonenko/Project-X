/** The terminal owns source page time and guarded navigation, never simulation state. */
import { useEffect, useRef, useState } from 'react';
import type { TerminalPresentationProps } from '@engine/ui/terminal-presentation';
import { SourceControl } from '../source-control';
import { TerminalPlane, useTerminalArtwork } from './terminal-artwork';
import { terminalContent, terminalPose } from './terminal-content';
import './terminal.css';

export function TerminalPresentation({ onReturnToMenu, onRestart, saveTools }: TerminalPresentationProps) {
  const artwork = useTerminalArtwork();
  const [elapsed, setElapsed] = useState(0);
  const [exitEpoch, setExitEpoch] = useState<number | null>(null);
  const [hovered, setHovered] = useState(false);
  const activated = useRef(false);
  const completed = useRef(false);
  const pose = terminalPose(elapsed, exitEpoch !== null);
  const controlAvailable = artwork.ready === 'ready' && exitEpoch === null && pose.frame === 26;
  useEffect(() => {
    if (artwork.ready !== 'ready') return;
    const epoch = exitEpoch ?? performance.now();
    setElapsed(0);
    const timer = window.setInterval(
      () => {
        const time = performance.now() - epoch;
        setElapsed(time);
        const next = terminalPose(time, exitEpoch !== null);
        if (next.frame === 26 || next.frame === 41) window.clearInterval(timer);
      },
      Math.ceil(1000 / 13)
    );
    return () => window.clearInterval(timer);
  }, [artwork.ready, exitEpoch]);
  useEffect(() => {
    if (pose.frame !== 41 || completed.current) return;
    completed.current = true;
    onReturnToMenu();
  }, [pose.frame, onReturnToMenu]);
  const b = terminalContent.control.bounds;
  return (
    <main className="bm1-terminal-presentation">
      <div
        className="bm1-terminal-stage-shell"
        data-terminal-state={artwork.ready === 'ready' ? 'terminal' : artwork.ready}
        data-terminal-frame={pose.frame}
        data-terminal-alpha={pose.alpha}
      >
        {artwork.images && <TerminalPlane image={artwork.images.get('terminal-page-26.svg')!} opacity={pose.alpha} />}
        {controlAvailable && artwork.images && (
          <TerminalPlane image={artwork.images.get(terminalContent.control.file)!} opacity={hovered ? 0 : 1} />
        )}
        <svg
          className="bm1-terminal-stage"
          width="600"
          height="450"
          viewBox="0 0 600 450"
          role="group"
          aria-label="Player destroyed"
        >
          {controlAvailable && (
            <g onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}>
              <SourceControl
                control={{
                  scriptOffset: 1694,
                  name: 'reincarnate',
                  depth: 3,
                  artwork: null,
                  paths: [`M${b.left},${b.top} H${b.right} V${b.bottom} H${b.left} Z`],
                }}
                label="Reincarnate"
                onActivate={() => {
                  if (activated.current) return;
                  activated.current = true;
                  setHovered(false);
                  setElapsed(0);
                  setExitEpoch(performance.now());
                }}
              />
            </g>
          )}
        </svg>
        {artwork.ready !== 'ready' && (
          <div className="bm1-terminal-art-status" role="status">
            {artwork.ready === 'loading'
              ? 'Loading original terminal artwork…'
              : 'Original terminal artwork is unavailable.'}
            {artwork.ready === 'failed' && (
              <button type="button" onClick={artwork.retry}>
                Retry artwork
              </button>
            )}
          </div>
        )}
      </div>
      <details className="bm1-terminal-recovery">
        <summary>Browser recovery</summary>
        <p>Start a new session or load a saved game with these browser tools.</p>
        <button type="button" onClick={onReturnToMenu}>
          Return to menu
        </button>
        <button type="button" onClick={onRestart}>
          Restart current start
        </button>
        {saveTools}
      </details>
    </main>
  );
}
