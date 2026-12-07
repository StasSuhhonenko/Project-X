/** Acceptance at the actual content/save boundary, independent of scene assets. */
import { expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import skin from '../../modules/demo/renderer-fixtures/pixi-spatial.json';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule, loadGameModule } from '../../src/content/game-module';
import { GameModuleSchema } from '../../src/content/schemas/game-module';
import { createPixiSceneDefinition, loadPixiSceneDefinition } from '../../src/rendering/pixi/configuration';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { rules } from '../fixtures/quiet-demo-rules';

it('loads gameplay and validates saves without fetching an image manifest', async () => {
  const requested: string[] = [];
  const game = await loadGameModule(rules, async url => {
    requested.push(String(url));
    if (url !== '/game/module.json') throw new Error('Spatial assets are absent.');
    return Response.json(demo);
  });
  expect(requested).toEqual(['/game/module.json']);
  expect(game.definition).not.toHaveProperty('visuals');
  expect(game.definition).not.toHaveProperty('starField');
  expect(Object.keys(game.definition.viewport)).toEqual(['width', 'height']);
  const store = createAppStore(game);
  store.getState().startGame('signal-weaver');
  Array.from({ length: 25 }).forEach(() =>
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true })
  );
  const saved = store.getState().captureSaveSnapshot();
  store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(saved)));
  expect(store.getState().captureSaveSnapshot()).toEqual(saved);
});

it('keeps per-tick state and RNG exact while artwork and visual camera change', () => {
  const game = createGameModule(demo, rules);
  const original = createPixiSceneDefinition(game.definition, skin);
  const reskin = structuredClone(skin);
  reskin.visuals.entities.forEach(item => {
    item.nativeSize.width *= 3;
    item.nativeSize.height *= 2;
  });
  const alternate = createPixiSceneDefinition(game.definition, {
    ...reskin,
    viewport: { ...reskin.viewport, cameraAnchor: { x: 100, y: 90 } },
  });
  const first = createAppStore(game),
    second = createAppStore(game);
  first.getState().startGame('courier');
  second.getState().startGame('courier');
  const target = first.getState().world!.entities.find(entity => entity.kind === 'station')!;
  first.getState().selectTarget(target.id);
  second.getState().selectTarget(target.id);
  expect(original.viewport).not.toEqual(alternate.viewport);
  expect(original.visuals.entities[0]!.nativeSize).not.toEqual(alternate.visuals.entities[0]!.nativeSize);
  Array.from({ length: 50 }, (_, tick) => {
    const commands = {
      ...IDLE_PLAYER_CONTROLS,
      accelerate: tick < 5,
      firePrimary: tick % 9 === 0,
      fireSecondary: true,
      fireTertiary: true,
      turnRight: tick > 10 && tick < 18,
    };
    first.getState().advanceWorld(commands);
    second.getState().advanceWorld(commands);
    expect(second.getState().world).toEqual(first.getState().world);
  });
  expect(first.getState().world!.randomState).toBe(second.getState().world!.randomState);
});

it('rejects absent, dangling and image-shaped authoritative geometry before activation', () => {
  const playerId = demo.starts[0]!.player.entityDefinitionId;
  const missing = {
    ...demo,
    combatGeometry: {
      ...demo.combatGeometry,
      entities: demo.combatGeometry.entities.filter(item => item.entityDefinitionId !== playerId),
    },
  };
  expect(() => createGameModule(missing, rules)).toThrow('geometry');
  expect(GameModuleSchema.safeParse({ ...demo, combatGeometry: undefined }).success).toBe(false);
  expect(
    GameModuleSchema.safeParse({
      ...demo,
      combatGeometry: {
        ...demo.combatGeometry,
        entities: [{ ...demo.combatGeometry.entities[0], entityDefinitionId: 999 }],
      },
    }).success
  ).toBe(false);
  expect(
    GameModuleSchema.safeParse({
      ...demo,
      combatGeometry: {
        ...demo.combatGeometry,
        entities: demo.combatGeometry.entities.map(item => ({ ...item, image: 'assets/ship.png' })),
      },
    }).success
  ).toBe(false);
});

it('rejects missing/mismatched spatial configuration independently of headless content', async () => {
  const game = createGameModule(demo, rules);
  await expect(loadPixiSceneDefinition(game.definition, async () => new Response('', { status: 404 }))).rejects.toThrow(
    'HTTP 404'
  );
  expect(() => createPixiSceneDefinition(game.definition, { ...skin, moduleVersion: 'other' })).toThrow('differs');
  expect(() =>
    createPixiSceneDefinition(game.definition, { ...skin, visuals: { ...skin.visuals, entities: [] } })
  ).toThrow();
});

it('rejects pre-refactor saves without replacing the active session', () => {
  const store = createAppStore(createGameModule(demo, rules));
  store.getState().startGame('surveyor');
  const world = store.getState().world;
  const saved = store.getState().captureSaveSnapshot();
  expect(() => store.getState().restoreSaveSnapshot({ ...saved, saveSchemaVersion: 8 })).toThrow();
  expect(store.getState().world).toBe(world);
  expect(selectPlayerEntity(world!).definitionId).toBe(demo.starts[0]!.player.entityDefinitionId);
  const extended = createGameModule(
    {
      ...demo,
      content: {
        ...demo.content,
        entityDefinitions: [...demo.content.entityDefinitions, { ...demo.content.entityDefinitions[0], id: 99 }],
      },
    },
    rules
  );
  const independent = createAppStore(extended);
  independent.getState().startGame('surveyor');
  const valid = independent.getState().captureSaveSnapshot();
  const original = independent.getState().world;
  const missingGeometry = {
    ...valid,
    world: {
      ...valid.world,
      entities: valid.world.entities.map(entity =>
        entity.kind === 'player-ship' ? { ...entity, definitionId: 99 } : entity
      ),
    },
  };
  expect(() => independent.getState().restoreSaveSnapshot(missingGeometry)).toThrow('authoritative entity geometry');
  expect(independent.getState().world).toBe(original);
});
