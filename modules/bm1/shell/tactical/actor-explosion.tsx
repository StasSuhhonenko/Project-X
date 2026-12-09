/** Six source frames, independently queued for every committed ship/station death. */
import { useEffect, useRef, useState } from 'react';
import type { PresentedFrameSource } from '@engine/rendering/contracts/presented-frame';
import type { PixiSceneDefinition } from '@engine/rendering/pixi/configuration';
import { entityVisualSize } from '@engine/rendering/pixi/entity-visual-size';
import { worldToScreen } from '@engine/rendering/shared/world-camera';
import { devFreeze } from '@engine/simulation/dev-checks';
import type { ActorDeathEvent } from '@engine/simulation/model/actor-death-event';
import { observeActorDeaths, type ActorDeathSource } from '@engine/ui/actor-death-source';
import type { GameHudView } from '@engine/ui/game-hud-view';
import { usePresentedFrame } from '@engine/ui/use-presented-frame';
import { runtimeAssetUrl } from '../artwork/runtime-assets';

export const actorExplosionAssets = devFreeze(
  Array.from({ length: 6 }, (_, index) => `actor-explosion-${21 + index}.svg`)
);
export const actorExplosionAsset = (file: string) => runtimeAssetUrl(`assets/actor-explosion/${file}`);

/** The recovered final bitmap averages about 100 logical pixels across its two
 * axes. Normalize that footprint to the actor's average unrotated dimensions.
 * This preserves the six captured poses, rather than inventing a growth curve
 * for the original nested explosionwave timeline. Units are world pixels. */
export function actorExplosionSize(definition: PixiSceneDefinition, definitionId: number): number | null {
  const visual = definition.visuals.entities.find(item => item.entityDefinitionId === definitionId);
  if (!visual) return null;
  const size = entityVisualSize(visual);
  return (size.width + size.height) / 2;
}

type Explosion = { readonly event: ActorDeathEvent; readonly epoch: number };

/** Subscription receives every publication before React can coalesce ticks.
 * Queued effects own wall-clock paint only; neither selection nor notice text
 * participates. Restore/remount seeds a baseline and disposal drops the queue. */
export function ActorExplosion({
  source,
  presentedFrameSource,
  hud,
  available,
  definition,
}: {
  readonly source?: ActorDeathSource | undefined;
  readonly presentedFrameSource?: PresentedFrameSource | undefined;
  readonly hud: GameHudView;
  readonly available: boolean;
  readonly definition: PixiSceneDefinition;
}) {
  const enabled = useRef(available);
  enabled.current = available;
  const [effects, setEffects] = useState<readonly Explosion[]>([]);
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!source) return;
    return observeActorDeaths(source, events => {
      if (!enabled.current) return;
      const epoch = performance.now();
      setNow(epoch);
      setEffects(previous => [...previous, ...events.map(event => ({ event, epoch }))]);
    });
  }, [source]);
  useEffect(() => {
    if (!effects.length) return;
    const timer = window.setInterval(() => {
      const time = performance.now();
      setNow(time);
      setEffects(previous => previous.filter(effect => (time - effect.epoch) * 13 < 6000));
    }, 1000 / 13);
    return () => window.clearInterval(timer);
  }, [effects.length]);
  if (!available || !effects.length) return null;
  return (
    <ActorExplosionFrames
      effects={effects}
      now={now}
      hud={hud}
      definition={definition}
      presentedFrameSource={presentedFrameSource}
    />
  );
}

/** Display frames move the overlay with the world camera. The outer queue's
 * source-rate clock alone selects and expires the six authored poses. */
export function ActorExplosionFrames({
  effects,
  now,
  hud,
  definition,
  presentedFrameSource,
}: {
  readonly effects: readonly Explosion[];
  readonly now: number;
  readonly hud: GameHudView;
  readonly definition: PixiSceneDefinition;
  readonly presentedFrameSource?: PresentedFrameSource | undefined;
}) {
  const presented = usePresentedFrame(presentedFrameSource);
  if (!effects.length) return null;
  const camera = presented?.camera ?? { x: hud.positionX, y: hud.positionY };
  const zoom = presented?.zoom ?? hud.zoom;
  return (
    <svg className="bm1-hud-stage" viewBox="0 0 600 450" aria-label="Destroyed actor explosions">
      {effects.map(({ event, epoch }) => {
        const size = actorExplosionSize(definition, event.definitionId);
        if (size === null) return null;
        const frame = 21 + Math.min(5, Math.floor((Math.max(0, now - epoch) * 13) / 1000));
        const position = worldToScreen(event.position, camera, definition.viewport, zoom);
        return (
          <g
            key={event.actorEntityId}
            data-actor-id={event.actorEntityId}
            data-explosion-frame={frame}
            transform={`translate(${position.x} ${position.y}) scale(${size / 100 / zoom})`}
          >
            <image
              href={actorExplosionAsset(`actor-explosion-${frame}.svg`)}
              x="-300"
              y="-225"
              width="600"
              height="450"
            />
          </g>
        );
      })}
    </svg>
  );
}
