import { useEffect, useRef, useState, type JSX } from 'react';
import type { GameContent } from '../../world/content-schema';
import type { GameState } from '../../world/game-state';
import { startSystemScene } from './system-scene';

export interface SystemViewportProps {
  /** Start input and simulation after the first frame. Stop both on scene disposal. */
  readonly onReady: (resetCursor: () => void) => () => void;
  readonly content: GameContent;
  /** Latest committed state, sampled each frame without React tick renders. */
  readonly getState: () => GameState;
  readonly selectedId: string | null;
  readonly onSelect: (objectId: string | null) => void;
  /** Flight-plane cursor position in contracted metres. */
  readonly onCursorWorld: (point: Readonly<{ x: number; y: number }> | null) => void;
}

export function SystemViewport(props: SystemViewportProps): JSX.Element {
  const host = useRef<HTMLDivElement>(null);
  const current = useRef(props);
  current.current = props;
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    if (failure !== null) return;
    const element = host.current;
    if (!element) return;
    return startSystemScene(element, () => current.current, setFailure);
  }, [failure]);
  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden', background: '#03070f' }}>
      <div ref={host} style={{ position: 'absolute', inset: 0 }} />
      {failure !== null && (
        <p role="alert" style={{ position: 'absolute', inset: '40% 24px auto', color: '#f0d7b4', textAlign: 'center' }}>
          Game paused. The 3D view failed: {failure} <button onClick={() => setFailure(null)}>Retry</button>
        </p>
      )}
    </div>
  );
}
