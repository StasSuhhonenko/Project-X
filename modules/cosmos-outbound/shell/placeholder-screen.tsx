/** Temporary start screen until the slice's entry screen (New game, Continue) exists. */
import { useEffect, useRef, useState } from 'react';
import { startPlaceholderScene } from './placeholder-scene';

export function PlaceholderScreen({ title }: { readonly title: string }) {
  const view = useRef<HTMLDivElement>(null);
  const [sceneFailure, setSceneFailure] = useState<string | null>(null);
  useEffect(() => {
    const element = view.current;
    if (!element) return;
    const scene = startPlaceholderScene(element);
    if (scene.kind === 'failed') {
      setSceneFailure(scene.message);
      return;
    }
    return scene.dispose;
  }, []);
  return (
    <main style={{ position: 'fixed', inset: 0, background: '#03060c' }}>
      <div ref={view} style={{ position: 'absolute', inset: 0 }} />
      <div style={{ position: 'absolute', left: 32, bottom: 32, color: '#d8e4f0' }}>
        <h1 style={{ margin: 0, fontWeight: 300, letterSpacing: '0.08em' }}>{title}</h1>
        {sceneFailure ? (
          <p role="alert" style={{ margin: '8px 0 0' }}>
            The 3D view could not start: {sceneFailure}
          </p>
        ) : (
          <p style={{ margin: '8px 0 0', opacity: 0.7 }}>First playable slice in progress.</p>
        )}
      </div>
    </main>
  );
}
