/** Real Three math/model loading, with no GPU required for preflight tests. */
import { readFileSync } from 'node:fs';
import { BufferGeometry, Group, Vector3 } from 'three';
import { expect, it, vi } from 'vitest';
import data from '../../modules/demo/public/game/module.json';
import configData from '../../modules/demo/public/game/spatial.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { createTransformHistory } from '../../src/rendering/shared/transform-history';
import { createThreeCamera, modelYaw } from '../../src/rendering/three/camera';
import { validateThreeConfiguration } from '../../src/rendering/three/configuration';
import { createThreeEffects } from '../../src/rendering/three/effects';
import { validateSelfContainedGlb } from '../../src/rendering/three/glb-validation';
import { createThreeSpatialPresentation } from '../../src/rendering/three/spatial-presentation';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';

const game = createGameModule(data, rules);
const config = validateThreeConfiguration(game.definition, configData);
const bytes = new Uint8Array(readFileSync('modules/demo/public/game/assets/models/survey-wedge.glb')).buffer;
const request = () => {
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  const abort = new AbortController();
  return {
    world: store.getState().world!,
    sessionRevision: store.getState().sessionRevision,
    generation: 1,
    cosmeticSeed: 17,
    signal: abort.signal,
    abort,
  };
};

it.each([
  [0, 0, -1],
  [90, 1, 0],
  [180, 0, 1],
  [270, -1, 0],
])('maps heading %d to the documented planar cardinal direction', (heading, x, z) => {
  const forward = new Vector3(0, 0, -1).applyAxisAngle(new Vector3(0, 1, 0), modelYaw(heading!));
  expect(forward.x).toBeCloseTo(x!);
  expect(forward.z).toBeCloseTo(z!);
  expect(forward.y).toBe(0);
});

it('projects the configured angled camera synchronously without a renderer or DOM', () => {
  const camera = createThreeCamera(config.camera, game.definition.viewport);
  camera.update({ x: 300, y: -100 }, 1.5);
  const center = camera.project({ x: 300, y: -100 });
  expect(center.x).toBeCloseTo(game.definition.viewport.width / 2);
  expect(center.y).toBeCloseTo(game.definition.viewport.height / 2);
  const next = camera.project({ x: 330, y: -100 });
  expect(next.x).toBeGreaterThan(center.x);
  expect(next.y).not.toBeCloseTo(center.y);
});

it('parses the authored self-contained GLB and disposes preparation-owned geometry once', async () => {
  const disposed = vi.spyOn(BufferGeometry.prototype, 'dispose');
  try {
    validateSelfContainedGlb(bytes);
    const spatial = createThreeSpatialPresentation(game.definition, config, async () => new Response(bytes));
    const owner = await spatial.prepareScene(request());
    expect(spatial.projectPlayer).toBeUndefined();
    expect(disposed).not.toHaveBeenCalled();
    owner.dispose();
    owner.dispose();
    spatial.dispose();
    expect(disposed).toHaveBeenCalledOnce();
  } finally {
    disposed.mockRestore();
  }
});

it('releases a real parsed model when an unabortable fetch completes after cancellation', async () => {
  const disposed = vi.spyOn(BufferGeometry.prototype, 'dispose');
  try {
    let finish!: (response: Response) => void;
    const spatial = createThreeSpatialPresentation(
      game.definition,
      config,
      async () =>
        new Promise<Response>(resolve => {
          finish = resolve;
        })
    );
    const input = request();
    const pending = spatial.prepareScene(input);
    const rejected = expect(pending).rejects.toThrow('cancelled');
    input.abort.abort();
    finish(new Response(bytes));
    await rejected;
    expect(disposed).toHaveBeenCalledOnce();
    spatial.dispose();
  } finally {
    disposed.mockRestore();
  }
});

it('rejects model failure and malformed envelopes before any scene can attach', async () => {
  const spatial = createThreeSpatialPresentation(
    game.definition,
    config,
    async () => new Response('', { status: 404 })
  );
  await expect(spatial.prepareScene(request())).rejects.toThrow('HTTP 404');
  expect(() => validateSelfContainedGlb(bytes.slice(0, bytes.byteLength - 1))).toThrow('envelope');
  const badVersion = bytes.slice(0);
  new DataView(badVersion).setUint32(4, 1, true);
  expect(() => validateSelfContainedGlb(badVersion)).toThrow('envelope');
  ['../outside.glb', 'https://example.com/ship.glb', 'assets/model.gltf'].forEach(model => {
    expect(() => validateThreeConfiguration(game.definition, { ...configData, model })).toThrow();
  });
  spatial.dispose();
});

it.each(['expiry', 'emitter', 'target', 'restore'] as const)(
  'latches NPC Three beams between draws, anchors both endpoints and ends on %s',
  ending => {
    const initial = request().world;
    const emitter = initial.entities.find(actor => actor.kind === 'station')!;
    const player = selectPlayerEntity(initial);
    const parent = new Group();
    const effects = createThreeEffects(initial, game.definition, config, parent);
    const history = createTransformHistory(initial);
    const event = {
      tick: 1,
      emitterEntityId: emitter.id,
      targetEntityId: player.id,
      weaponDefinitionId: 101,
      origin: emitter.location.position,
      targetPosition: player.location.position,
    };
    const fired = { ...initial, tick: 1, npcBeamEvents: [event] };
    effects.advance(fired);
    history.advance(fired);
    const moved = {
      ...fired,
      tick: 2,
      npcBeamEvents: [],
      entities: fired.entities.map(actor =>
        actor.id === emitter.id
          ? {
              ...actor,
              location: {
                ...actor.location,
                position: { x: actor.location.position.x + 40, y: actor.location.position.y },
              },
            }
          : actor
      ),
    };
    effects.advance(moved);
    history.advance(moved);
    const bytes = JSON.stringify(moved);
    effects.render(1, history);
    expect(parent.children).toHaveLength(1);
    expect(parent.children[0]!.position.x).toBe((emitter.location.position.x + 40 + player.location.position.x) / 2);
    expect(parent.children[0]!.position.z).toBe((emitter.location.position.y + player.location.position.y) / 2);
    if (ending === 'restore') effects.reset(moved);
    if (ending !== 'restore') {
      const next = {
        ...moved,
        tick: ending === 'expiry' ? 7 : 3,
        entities: moved.entities
          .filter(actor => ending !== 'emitter' || actor.id !== emitter.id)
          .map(actor =>
            ending === 'target' && actor.kind === 'player-ship'
              ? { ...actor, condition: { ...actor.condition, hull: 0 } }
              : actor
          ),
      };
      effects.advance(next);
      history.advance(next);
    }
    effects.render(1, history);
    expect(parent.children).toHaveLength(0);
    expect(JSON.stringify(moved)).toBe(bytes);
    const restored = createThreeEffects(fired, game.definition, config, parent);
    restored.render(1, history);
    expect(parent.children).toHaveLength(0);
    restored.dispose();
    effects.dispose();
  }
);
