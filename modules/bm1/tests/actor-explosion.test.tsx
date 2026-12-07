/** Module-owned art uses generic death facts, independently of HUD notices. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { createPresentedFrameSource, PresentedFrameSnapshotSchema } from '@engine/rendering/contracts/presented-frame';
import { createPixiSceneDefinition, type PixiSceneDefinition } from '@engine/rendering/pixi/configuration';
import { worldToScreen } from '@engine/rendering/shared/world-camera';
import { selectGameHudView } from '@engine/ui/game-hud-selector';
import demo from '../../demo/public/game/module.json';
import { rules as demoRules } from '../../demo/rules';
import pack from '../public/game/module.json';
import spatial from '../public/game/spatial.json';
import { rules } from '../rules';
import { ActorExplosionFrames, actorExplosionSize } from '../shell/tactical/actor-explosion';

const game = createGameModule(pack, rules);
const store = createAppStore(game);
store.getState().startGame('earth-officer');
const hud = selectGameHudView(store.getState())!;
const definition = createPixiSceneDefinition(game.definition, spatial);
const event = (id: number, definitionId = 70) => ({
  actorEntityId: `entity-${id}`,
  kind: 'station' as const,
  definitionId,
  position: { x: hud.positionX + 100, y: hud.positionY },
  rotationDegrees: 0,
  tick: 1,
});

describe('every-death explosion paint', () => {
  it('follows the drawn camera and zoom at a fixed flipbook time, with committed geometry as fallback', () => {
    const { source, publish } = createPresentedFrameSource();
    const death = event(100);
    const markup = (now: number) =>
      renderToStaticMarkup(
        <ActorExplosionFrames
          definition={definition}
          hud={hud}
          now={now}
          effects={[{ event: death, epoch: 0 }]}
          presentedFrameSource={source}
        />
      );
    const transform = (camera: { x: number; y: number }, zoom: number) => {
      const { x, y } = worldToScreen(death.position, camera, definition.viewport, zoom);
      return `translate(${x} ${y}) scale(${actorExplosionSize(definition, death.definitionId)! / 100 / zoom})`;
    };
    const committed = { x: hud.positionX, y: hud.positionY };
    expect(markup(100)).toContain(transform(committed, hud.zoom));
    const drawn = { x: hud.positionX - 25, y: hud.positionY + 15 };
    publish(PresentedFrameSnapshotSchema.parse({ camera: drawn, zoom: 2, relativePositions: {} }));
    expect(markup(100)).toContain(transform(drawn, 2));
    expect(markup(100)).toContain('data-explosion-frame="22"');
    expect(markup(160)).toContain('data-explosion-frame="23"');
    publish(null);
    expect(markup(160)).toContain(transform(committed, hud.zoom));
  });
  it('paints simultaneous actors at their positions and definition sizes despite a hail notice overwrite', () => {
    const html = renderToStaticMarkup(
      <ActorExplosionFrames
        definition={definition}
        hud={{ ...hud, noticeCode: 'npc-hail' }}
        now={100}
        effects={[
          { event: event(100), epoch: 0 },
          { event: event(101, 83), epoch: 0 },
        ]}
      />
    );
    expect(html.match(/data-actor-id=/g)).toHaveLength(2);
    expect(html.match(/data-explosion-frame="22"/g)).toHaveLength(2);
    expect(html).toContain('ship-explosion-frame-02.svg');
    expect(actorExplosionSize(definition, 70)).not.toBe(actorExplosionSize(definition, 83));
  });
  it('paints no art for an independent module with no explosion assets', () => {
    const independent = createGameModule(demo, demoRules);
    // Its ordinary presentation never mounts the optional BM1 effect at all.
    // Missing mappings are also a safe empty paint path if facts arrive late.
    const absent = { ...independent.definition, visuals: { entities: [] } } as unknown as PixiSceneDefinition;
    expect(actorExplosionSize(absent, 70)).toBeNull();
    const html = renderToStaticMarkup(
      <ActorExplosionFrames definition={absent} hud={hud} now={0} effects={[{ event: event(100), epoch: 0 }]} />
    );
    expect(html).not.toContain('<image');
  });
});
