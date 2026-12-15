/** The ordinary player remains in the retained world; only explosion ink is added above it. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PlayerSpatialView } from '@engine/ui/player-spatial-view';
import { playerActorScale } from '../artwork/player-actor-scale';
import { playerHull } from '../artwork/player-hull-art';
import type { useTerminalArtwork } from './terminal-artwork';

export function PlayerDeathExplosion({
  images,
  spatial,
  definitionId,
}: {
  readonly images: ReturnType<typeof useTerminalArtwork>['images'];
  readonly spatial: PlayerSpatialView;
  readonly definitionId: number;
}) {
  const [frame, setFrame] = useState(21);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const epoch = performance.now();
    const timer = window.setInterval(
      () => setFrame(21 + Math.min(5, Math.floor(((performance.now() - epoch) * 13) / 1000))),
      Math.ceil(1000 / 13)
    );
    return () => window.clearInterval(timer);
  }, []);
  useLayoutEffect(() => {
    const context = canvas.current?.getContext('2d');
    const image = images?.get(`terminal-death-${frame}.svg`);
    if (!context || !image) return;
    context.clearRect(0, 0, 600, 450);
    context.save();
    context.translate(spatial.x, spatial.y);
    context.rotate((spatial.headingDegrees * Math.PI) / 180);
    const scale = playerActorScale(playerHull(definitionId)?.playerScale, spatial.zoom);
    context.scale(scale, scale);
    context.drawImage(image, -300, -225, 600, 450);
    context.restore();
  }, [images, frame, spatial, definitionId]);
  return (
    <canvas
      ref={canvas}
      width="600"
      height="450"
      className="bm1-hud-stage"
      data-player-death-frame={frame}
      aria-label="Player explosion"
    />
  );
}
