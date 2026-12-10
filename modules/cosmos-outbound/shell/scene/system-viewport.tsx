import { useEffect, useRef, useState, type JSX } from 'react';
import type { GameContent } from '../../world/content-schema';
import type { GameState } from '../../world/game-state';
import { startSystemScene } from './system-scene';

export interface SystemViewportProps {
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
    const element = host.current;
    if (!element) return;
    setFailure(null);
    return startSystemScene(element, () => current.current, setFailure);
  }, []);
  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden', background: '#03070f' }}>
      <div ref={host} style={{ position: 'absolute', inset: 0 }} />
      {failure && (
        <p role="alert" style={{ position: 'absolute', inset: '40% 24px auto', color: '#f0d7b4', textAlign: 'center' }}>
          The 3D view could not start: {failure}
        </p>
      )}
    </div>
  );
}
