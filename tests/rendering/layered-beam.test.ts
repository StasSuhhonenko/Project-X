/** Independent authored layers verify affine composition and keypose lifetime
 * without relying on a GPU or a concrete game's recovered image geometry. */
import { describe, expect, it, vi } from 'vitest';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import type { PixiSceneDefinition as GameModuleDefinition } from '../../src/rendering/pixi/configuration';
import { createNpcBeamEffects } from '../../src/rendering/pixi/npc-beam-effects';
import { createPlayerBeamEffect } from '../../src/rendering/pixi/player-beam-effect';
import { sceneAssetPaths } from '../../src/rendering/pixi/scene-asset-paths';
import { createTransformHistory } from '../../src/rendering/shared/transform-history';
import { parseWorldState, selectPlayerEntity } from '../../src/simulation/model/world-state';
import { createRenderingFixture, demoRenderingSource as data } from '../fixtures/rendering-module';

const ink = vi.hoisted(() => ({ sprites: [] as any[] }));
vi.mock('pixi.js', () => ({
  Sprite: class {
    visible = false;
    texture: unknown;
    anchor = { set: vi.fn() };
    position = { set: vi.fn() };
    setFromMatrix = vi.fn();
    destroy = vi.fn();
    constructor(texture: unknown) {
      this.texture = texture;
      ink.sprites.push(this);
    }
  },
  Matrix: class {
    constructor(
      public a: number,
      public b: number,
      public c: number,
      public d: number,
      public tx: number,
      public ty: number
    ) {}
  },
}));

type Visual = GameModuleDefinition['visuals']['weaponBeams'][number];
const visual: Visual = {
  weaponDefinitionId: 101,
  image: 'assets/a.png',
  nativeSize: { width: 10, height: 2 },
  logicalSize: { width: 100, height: 10 },
  pivot: { x: 0, y: 0, status: 'verified' },
  durationFrames: 3,
  impactScatterWorldUnits: 0,
  frameCycleTicks: 3,
  frames: [
    {
      firstAgeTick: 0,
      layers: [
        { image: 'assets/a.png', nativeSize: { width: 10, height: 2 }, bitmapTransform: [0.5, 0.25, 0.1, 0.5, -1, -2] },
        { image: 'assets/a.png', nativeSize: { width: 10, height: 2 }, bitmapTransform: [0.4, -0.2, 0.2, 0.6, 2, 1] },
        { image: 'assets/a.png', nativeSize: { width: 10, height: 2 }, bitmapTransform: [0.3, 0, 0, 0.7, 0, 0] },
      ],
    },
    {
      firstAgeTick: 1,
      layers: [
        { image: 'assets/b.png', nativeSize: { width: 10, height: 2 }, bitmapTransform: [0.6, 0, 0, 0.8, 1, 1] },
      ],
    },
  ],
};
function fixture() {
  const module = createRenderingFixture(data, rules),
    store = createAppStore(module);
  store.getState().startGame('surveyor');
  const initial = store.getState().world!,
    player = selectPlayerEntity(initial),
    target = initial.entities.find(entity => entity.kind === 'station')!;
  const base = parseWorldState({
    ...initial,
    entities: initial.entities.map(entity => {
      if (entity.id === player.id)
        return {
          ...player,
          equipment: { ...player.equipment!, ownedWeaponIds: [101, null, null, null] },
          armament: { ...player.armament, weaponDefinitionId: 101 },
        };
      if (entity.id === target.id)
        return {
          ...target,
          location: {
            ...target.location,
            position: { x: player.location.position.x + 100, y: player.location.position.y },
          },
        };
      return entity;
    }),
  });
  const shot = parseWorldState({
    ...base,
    tick: 1,
    entities: base.entities.map(entity =>
      entity.kind !== 'player-ship'
        ? entity
        : {
            ...entity,
            armament: {
              ...entity.armament,
              shotSequence: 1,
              resolvedShotSequence: 1,
              lastAcceptedShot: { sequence: 1, weaponDefinitionId: 101, targetEntityId: target.id, tick: 1 },
            },
          }
    ),
  });
  return { module, base, shot };
}
describe('layered beam presentation', () => {
  it('composes shear/registration with range/zoom, switches keyposes and hides every layer on expiry', () => {
    const { module, base, shot } = fixture(),
      history = createTransformHistory(base);
    const textureA = {} as any,
      textureB = {} as any;
    const effect = createPlayerBeamEffect(visual, textureA, base, new Map([['assets/b.png', textureB]]));
    expect(effect.sprites).toHaveLength(3);
    effect.advance(shot, history);
    history.advance(shot);
    effect.render(1, history, history.sample(base.playerEntityId, 1)!, module.definition.viewport, 2);
    expect(effect.sprites.every(sprite => sprite.visible)).toBe(true);
    const matrix = (effect.sprite.setFromMatrix as any).mock.calls[0][0];
    expect(matrix).toMatchObject({ a: 0.25, b: 0.125, c: 0.05, d: 0.25, tx: 359.5, ty: 239 });
    effect.advance({ ...shot, tick: 2 }, history);
    effect.render(1, history, history.sample(base.playerEntityId, 1)!, module.definition.viewport, 2);
    expect(effect.sprite.texture).toBe(textureB);
    expect(effect.sprites.slice(1).every(sprite => !sprite.visible)).toBe(true);
    effect.advance({ ...shot, tick: 4 }, history);
    effect.render(1, history, history.sample(base.playerEntityId, 1)!, module.definition.viewport, 2);
    expect(effect.sprites.every(sprite => !sprite.visible)).toBe(true);
  });
  it('preloads every keypose image and restores without replaying an old accepted beam', () => {
    const { module, shot } = fixture();
    const definition = { ...module.definition, visuals: { ...module.definition.visuals, weaponBeams: [visual] } };
    expect(sceneAssetPaths(shot, definition)).toEqual(expect.arrayContaining(['assets/a.png', 'assets/b.png']));
    const history = createTransformHistory(shot),
      effect = createPlayerBeamEffect(visual, {} as any, shot);
    effect.advance(shot, history);
    effect.render(1, history, history.sample(shot.playerEntityId, 1)!, definition.viewport, 1);
    expect(effect.sprites.every(sprite => !sprite.visible)).toBe(true);
    expect(Object.isFrozen(effect.sprites)).toBe(true);
  });
});

describe('NPC and station beam clips', () => {
  it('anchors at the moving station, latches across publications without a draw, and expires at the authored duration', () => {
    const { module, base } = fixture();
    const emitter = base.entities.find(actor => actor.kind === 'station')!;
    const target = base.playerEntityId;
    const history = createTransformHistory(base);
    const effect = createPlayerBeamEffect(
      visual,
      {} as any,
      base,
      new Map([['assets/b.png', {} as any]]),
      0,
      emitter.id
    );
    const shot = parseWorldState({
      ...base,
      tick: 1,
      npcBeamEvents: [
        {
          tick: 1,
          emitterEntityId: emitter.id,
          targetEntityId: target,
          weaponDefinitionId: 101,
          origin: emitter.location.position,
          targetPosition: selectPlayerEntity(base).location.position,
        },
      ],
    });
    const before = JSON.stringify(shot);
    effect.advance(shot, history);
    history.advance(shot);
    // Skip a display frame and the event disappears from authoritative history.
    const next = parseWorldState({
      ...shot,
      tick: 3,
      npcBeamEvents: [],
      entities: shot.entities.map(actor =>
        actor.id === emitter.id
          ? {
              ...actor,
              location: {
                ...actor.location,
                position: { x: emitter.location.position.x + 20, y: emitter.location.position.y },
              },
            }
          : actor
      ),
    });
    effect.advance(next, history);
    history.advance(next);
    effect.render(1, history, history.sample(target, 1)!, module.definition.viewport, 1);
    expect(effect.sprite.visible).toBe(true);
    const matrix = (effect.sprite.setFromMatrix as any).mock.calls.at(-1)[0];
    expect(matrix.tx).toBeCloseTo(module.definition.viewport.width / 2 + 118.8);
    effect.advance({ ...next, tick: 4 }, history);
    effect.render(1, history, history.sample(target, 1)!, module.definition.viewport, 1);
    expect(effect.sprites.every(sprite => !sprite.visible)).toBe(true);
    expect(JSON.stringify(shot)).toBe(before); // presentation cannot replay damage
  });

  it.each(['emitter', 'target', 'restore'] as const)('ends the clip on %s without changing the world', reason => {
    const { module, base } = fixture();
    const emitter = base.entities.find(actor => actor.kind === 'station')!;
    const history = createTransformHistory(base);
    const shot = {
      ...base,
      tick: 1,
      npcBeamEvents: [
        {
          tick: 1,
          emitterEntityId: emitter.id,
          targetEntityId: base.playerEntityId,
          weaponDefinitionId: 101,
          origin: emitter.location.position,
          targetPosition: selectPlayerEntity(base).location.position,
        },
      ],
    };
    const effect = createPlayerBeamEffect(
      visual,
      {} as any,
      base,
      new Map([['assets/b.png', {} as any]]),
      0,
      emitter.id
    );
    effect.advance(shot, history);
    if (reason === 'restore') effect.reset(shot);
    if (reason !== 'restore')
      effect.advance(
        {
          ...shot,
          tick: 2,
          npcBeamEvents: [],
          entities: shot.entities
            .filter(actor => reason !== 'emitter' || actor.id !== emitter.id)
            .map(actor =>
              reason === 'target' && actor.kind === 'player-ship'
                ? { ...actor, condition: { ...actor.condition, hull: 0 } }
                : actor
            ),
        },
        history
      );
    effect.render(1, history, history.sample(base.playerEntityId, 1)!, module.definition.viewport, 1);
    expect(effect.sprites.every(sprite => !sprite.visible)).toBe(true);
    const restored = createPlayerBeamEffect(
      visual,
      {} as any,
      shot,
      new Map([['assets/b.png', {} as any]]),
      0,
      emitter.id
    );
    restored.advance(shot, history);
    restored.render(1, history, history.sample(base.playerEntityId, 1)!, module.definition.viewport, 1);
    expect(restored.sprite.visible).toBe(false);
  });

  it('latches a published event in the scene registry and disposes its sprites after expiry', () => {
    const { module, base } = fixture();
    const emitter = base.entities.find(actor => actor.kind === 'station')!;
    const children: any[] = [];
    const parent = { addChild: (sprite: unknown) => children.push(sprite) } as any;
    const definition = { ...module.definition, visuals: { ...module.definition.visuals, weaponBeams: [visual] } };
    const registry = createNpcBeamEffects(
      base,
      definition,
      new Map([
        ['assets/a.png', {} as any],
        ['assets/b.png', {} as any],
      ]),
      parent
    );
    const history = createTransformHistory(base);
    const shot = {
      ...base,
      tick: 1,
      npcBeamEvents: [
        {
          tick: 1,
          emitterEntityId: emitter.id,
          targetEntityId: base.playerEntityId,
          weaponDefinitionId: 101,
          origin: emitter.location.position,
          targetPosition: selectPlayerEntity(base).location.position,
        },
      ],
    };
    registry.advance(shot, history);
    registry.advance({ ...shot, tick: 3, npcBeamEvents: [] }, history);
    registry.render(1, history, history.sample(base.playerEntityId, 1)!, definition.viewport, 1);
    expect(children[0].visible).toBe(true);
    registry.advance({ ...shot, tick: 4, npcBeamEvents: [] }, history);
    expect(children.every(sprite => sprite.destroy.mock.calls.length === 1)).toBe(true);
    registry.reset(shot);
    registry.advance(shot, history);
    expect(children).toHaveLength(3);
  });
});

it('anchors a mobile NPC beam at its own position and removes it when its NPC target dies', () => {
  const { module, base } = fixture();
  const npc = base.entities.find(actor => actor.kind === 'npc-ship')!;
  if (!npc || npc.kind !== 'npc-ship') throw Error('Fixture requires a mobile actor.');
  const victim = {
    ...npc,
    id: `entity-${base.nextEntitySequence}`,
    location: { ...npc.location, position: { x: npc.location.position.x + 200, y: npc.location.position.y } },
  };
  const initial = { ...base, nextEntitySequence: base.nextEntitySequence + 1, entities: [...base.entities, victim] };
  const history = createTransformHistory(initial);
  const effect = createPlayerBeamEffect(visual, {} as any, initial, new Map([['assets/b.png', {} as any]]), 0, npc.id);
  const world = {
    ...initial,
    tick: 1,
    npcBeamEvents: [
      {
        tick: 1,
        emitterEntityId: npc.id,
        targetEntityId: victim.id,
        weaponDefinitionId: 101,
        origin: npc.location.position,
        targetPosition: victim.location.position,
      },
    ],
  };
  effect.advance(world, history);
  history.advance(world);
  effect.render(1, history, history.sample(base.playerEntityId, 1)!, module.definition.viewport, 1);
  const matrix = (effect.sprite.setFromMatrix as any).mock.calls.at(-1)[0];
  const player = selectPlayerEntity(base);
  expect(matrix.tx).toBeCloseTo(
    module.definition.viewport.width / 2 + npc.location.position.x - player.location.position.x - 2
  );
  const removed = {
    ...world,
    tick: 2,
    npcBeamEvents: [],
    entities: world.entities.filter(actor => actor.id !== victim.id),
  };
  effect.advance(removed, history);
  history.advance(removed);
  effect.render(1, history, history.sample(base.playerEntityId, 1)!, module.definition.viewport, 1);
  expect(effect.sprites.every(sprite => !sprite.visible)).toBe(true);
});
