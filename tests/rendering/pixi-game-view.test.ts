/** Adapter contract tests use a small Pixi double; actual GPU appearance is a browser review. */
import { Sprite, type Texture } from 'pixi.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rules as bm1Rules } from '../../modules/bm1/rules';
import { withSeededRunabout } from '../../modules/bm1/tests/seeded-runabout';
import spatial from '../../modules/demo/renderer-fixtures/pixi-spatial.json';
import { createAppStore } from '../../src/app/app-store';
import { ConstructionSiteVisualSchema } from '../../src/content/schemas/game-module';
import {
  createPresentedFrameSource,
  PresentedFrameSnapshotSchema,
} from '../../src/rendering/contracts/presented-frame';
import { createPixiSceneDefinition } from '../../src/rendering/pixi/configuration';
import { createConstructionSiteAnimation } from '../../src/rendering/pixi/construction-site-visual';
import { createPixiGameView, type GameViewStateSource } from '../../src/rendering/pixi/pixi-game-view';
import type { PixiSceneLayerPreparation } from '../../src/rendering/pixi/pixi-game-view';
import { createPixiSpatialPresentation } from '../../src/rendering/pixi/spatial-presentation';
import { worldToScreen } from '../../src/rendering/shared/world-camera';
import { createStartConstructionIntent, selectConstructionView } from '../../src/ui/construction-view';
import { createConstructionFixture } from '../fixtures/construction-module';
import { rules } from '../fixtures/quiet-demo-rules';
import {
  bm1RenderingSource as bm1,
  createRenderingFixture,
  demoRenderingSource as demo,
} from '../fixtures/rendering-module';

const pixi = vi.hoisted(() => ({
  applications: [] as any[],
  sprites: [] as any[],
  load: vi.fn(),
  unload: vi.fn(async () => {}),
  init: vi.fn(),
  extract: vi.fn(),
  /** Pixi ticker callbacks registered by views; one call per rasterized frame. */
  ticks: [] as Array<() => void>,
}));
vi.mock('pixi.js', () => {
  class Container {
    children: any[] = [];
    parent?: Container;
    position = { set: vi.fn(), copyFrom: vi.fn() };
    scale = { set: vi.fn() };
    destroy = vi.fn(() => {
      if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
    });
    addChild(child: any) {
      child.parent = this;
      this.children.push(child);
    }
    addChildAt(child: any, index: number) {
      child.parent = this;
      this.children.splice(index, 0, child);
    }
    getChildIndex(child: any) {
      return this.children.indexOf(child);
    }
  }
  class Application {
    stage = new Container();
    renderer?: object;
    canvas = {
      style: { width: '', height: '' },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      getBoundingClientRect: vi.fn(() => ({ left: 0, top: 0, width: 720, height: 480 })),
    };
    async init(...args: unknown[]) {
      await pixi.init.apply(this, args);
      this.renderer = { resolution: 1, resize: vi.fn(), extract: { canvas: pixi.extract } };
    }
    ticker = { add: vi.fn((callback: () => void) => pixi.ticks.push(callback)) };
    destroy = vi.fn();
    constructor() {
      pixi.applications.push(this);
    }
  }
  class Sprite extends Container {
    anchor = { set: vi.fn() };
    setFromMatrix = vi.fn(matrix => ({ ...matrix }));
    constructor(public texture: unknown) {
      super();
      pixi.sprites.push(this);
    }
  }
  class Matrix {
    set(a: number, b: number, c: number, d: number, tx: number, ty: number) {
      return { a, b, c, d, tx, ty };
    }
  }
  class Graphics extends Container {
    poly() {
      return this;
    }
    circle() {
      return this;
    }
    fill() {
      return this;
    }
    stroke() {
      return this;
    }
    // BM1 publishes a damage mask; its per-actor stencil path needs no geometry here.
    clear() {
      return this;
    }
    moveTo() {
      return this;
    }
    lineTo() {
      return this;
    }
    quadraticCurveTo() {
      return this;
    }
    closePath() {
      return this;
    }
    cut() {
      return this;
    }
  }
  class Rectangle {
    constructor(
      public x: number,
      public y: number,
      public width: number,
      public height: number
    ) {}
  }
  // BM1 publishes a shield flash; its shared filter needs only identity here.
  class ColorMatrixFilter {
    matrix: number[] = [];
    destroy = vi.fn();
  }
  return {
    Application,
    Container,
    Sprite,
    Graphics,
    Matrix,
    Rectangle,
    ColorMatrixFilter,
    UPDATE_PRIORITY: { UTILITY: -50 },
    Assets: { load: pixi.load, unload: pixi.unload },
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  pixi.applications.length = 0;
  pixi.sprites.length = 0;
  pixi.ticks.length = 0;
  pixi.load.mockReset();
  pixi.unload.mockClear();
  pixi.init.mockReset();
  pixi.extract.mockReset();
});

describe('construction-site view clock', () => {
  const image = 'assets/inspection-vehicle.svg';
  const nativeSize = { width: 10, height: 10 };
  const publication = {
    image: 'assets/scaffold.png',
    nativeSize,
    animation: {
      frameRate: 10,
      artwork: [{ image, nativeSize }],
      layers: [
        {
          keyframes: [
            { duration: 2, tweenKind: 'none', samples: [[{ image, matrix: [1, 0, 0, 1, 2, 0] }]] },
            {
              duration: 2,
              tweenKind: 'motion',
              samples: [[{ image, matrix: [1, 0, 0, 1, 4, 0] }], [{ image, matrix: [0, 1, -1, 0, 8, 0] }]],
            },
          ],
        },
      ],
    },
  };
  it('repeats holds, uses exact recorded samples and starts a fresh view at frame zero', () => {
    const { animation } = ConstructionSiteVisualSchema.parse(publication);
    const texture = { orig: nativeSize } as Texture;
    const textures = new Map([[image, texture]]);
    const scaffold = { position: {}, rotation: 0, visible: true, alpha: 1 } as Sprite;
    const view = createConstructionSiteAnimation(animation!, textures);
    const sprite = pixi.sprites.at(-1);
    view.render(5000, scaffold, 2);
    expect(sprite.setFromMatrix).toHaveBeenLastCalledWith({ a: 1, b: 0, c: 0, d: 1, tx: 2, ty: 0 });
    expect(view.container.scale.set).toHaveBeenLastCalledWith(0.5);
    view.render(5199, scaffold, 2);
    expect(sprite.setFromMatrix).toHaveBeenLastCalledWith({ a: 1, b: 0, c: 0, d: 1, tx: 2, ty: 0 });
    view.render(5200, scaffold, 2);
    expect(sprite.setFromMatrix).toHaveBeenLastCalledWith({ a: 1, b: 0, c: 0, d: 1, tx: 4, ty: 0 });
    view.render(5300, scaffold, 2);
    expect(sprite.setFromMatrix).toHaveBeenLastCalledWith({ a: 0, b: 1, c: -1, d: 0, tx: 8, ty: 0 });
    view.render(5400, scaffold, 2);
    expect(sprite.setFromMatrix).toHaveBeenLastCalledWith({ a: 1, b: 0, c: 0, d: 1, tx: 2, ty: 0 });

    const restoredView = createConstructionSiteAnimation(animation!, textures);
    restoredView.render(9000, scaffold, 1);
    expect(pixi.sprites.at(-1).setFromMatrix).toHaveBeenLastCalledWith({ a: 1, b: 0, c: 0, d: 1, tx: 2, ty: 0 });
  });
  it('rejects undeclared images and incomplete tween samples', () => {
    const badPath = structuredClone(publication);
    badPath.animation.artwork[0]!.image = 'assets/something-else.svg';
    expect(ConstructionSiteVisualSchema.safeParse(badPath).success).toBe(false);
    const badTween = structuredClone(publication);
    badTween.animation.layers[0]!.keyframes[1]!.samples.pop();
    expect(ConstructionSiteVisualSchema.safeParse(badTween).success).toBe(false);
  });
  it('binds the authored offset and orientation when construction starts in a live view', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    let nowMs = 1000;
    vi.stubGlobal('performance', { now: () => nowMs });
    pixi.load.mockImplementation(async (url: string) => ({ url, orig: nativeSize }));
    const game = createConstructionFixture();
    const scene = createPixiSceneDefinition(game.definition, {
      ...spatial,
      visuals: {
        ...spatial.visuals,
        constructionSite: { ...publication, scaffoldOffset: { x: -2, y: -3 }, rotationDegrees: 0 },
      },
    });
    const store = createAppStore(game);
    store.getState().startGame('surveyor');
    const host = { appendChild: vi.fn() };
    const view = await createPixiGameView(host as unknown as HTMLElement, store, scene);
    store.getState().selectTarget(store.getState().world!.entities.find(entity => entity.kind === 'station')!.id);
    expect(
      store.getState().purchasePlan(selectConstructionView(store.getState(), game)!.offers[0]!.purchaseIntent)
    ).toBe(true);
    const intent = createStartConstructionIntent(selectConstructionView(store.getState(), game)!, 0, 'Marker', null)!;
    expect(store.getState().startConstruction(intent)).toBe(true);
    const world = store.getState().world;
    view.render(1);
    const scaffold = pixi.sprites.find(sprite => sprite.texture?.url === '/game/assets/scaffold.png');
    const overlay = pixi.sprites.find(sprite => sprite.texture?.url === '/game/' + image);
    expect(scaffold.anchor.set).toHaveBeenCalledWith(0.2, 0.3);
    expect(scaffold.rotation).toBe(0);
    expect(overlay.setFromMatrix).toHaveBeenLastCalledWith({ a: 1, b: 0, c: 0, d: 1, tx: 2, ty: 0 });
    const snapshot = store.getState().captureSaveSnapshot();
    nowMs += 300;
    view.render(1);
    expect(overlay.setFromMatrix).toHaveBeenLastCalledWith({ a: 0, b: 1, c: -1, d: 0, tx: 8, ty: 0 });
    expect(store.getState().world).toBe(world);
    expect(store.getState().captureSaveSnapshot()).toEqual(snapshot);
    view.destroy();

    nowMs += 200;
    store.getState().restoreSaveSnapshot(snapshot);
    const priorSprites = pixi.sprites.length;
    const restoredView = await createPixiGameView(host as unknown as HTMLElement, store, scene);
    const restoredOverlay = pixi.sprites.slice(priorSprites).find(sprite => sprite.texture?.url === '/game/' + image);
    expect(restoredOverlay).not.toBe(overlay);
    expect(restoredOverlay.setFromMatrix).toHaveBeenLastCalledWith({ a: 1, b: 0, c: 0, d: 1, tx: 2, ty: 0 });
    restoredView.destroy();
  });
});

describe('planet scene adapter', () => {
  it('publishes the same fractional camera, zoom and positions as the sprites, outside capture and world commits', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    pixi.load.mockImplementation(async (url: string) => url);
    pixi.extract.mockReturnValue({ toDataURL: () => 'data:image/png;base64,fixture' });
    const module = createRenderingFixture(demo, rules);
    const store = createAppStore(module);
    store.getState().startGame('surveyor');
    const initial = store.getState().world!;
    const { source, publish } = createPresentedFrameSource();
    const notified = vi.fn(source.getSnapshot);
    const unsubscribe = source.subscribe(notified);
    expect(source.getSnapshot()).toBeNull();
    const view = await createPixiGameView(
      { appendChild: vi.fn() } as unknown as HTMLElement,
      store,
      module.definition,
      { publishPresentedFrame: publish }
    );
    // Publication waits for Pixi's rasterization of the painted stage.
    const rasterize = () => pixi.ticks.forEach(callback => callback());
    expect(source.getSnapshot()).toBeNull();
    rasterize();
    const first = source.getSnapshot()!;
    store.getState().advanceWorld({
      accelerate: true,
      decelerate: false,
      turnLeft: false,
      turnRight: false,
      zoomOut: true,
    });
    const committed = store.getState().world!;
    expect(source.getSnapshot()).toBe(first);
    view.render(0.5);
    expect(source.getSnapshot()).toBe(first);
    rasterize();
    const snapshot = source.getSnapshot()!;
    // A repeated rasterization of an unchanged stage publishes nothing new.
    rasterize();
    expect(notified.mock.results.at(-1)?.value).toBe(snapshot);
    expect(notified).toHaveBeenCalledTimes(2);
    expect(PresentedFrameSnapshotSchema.parse(snapshot)).toEqual(snapshot);
    expect(snapshot.camera).toEqual({ x: first.camera.x, y: first.camera.y - 0.25 });
    expect(snapshot.zoom).toBe(1.5);
    expect([snapshot, snapshot.camera, snapshot.relativePositions].every(Object.isFrozen)).toBe(true);
    const [planet, station] = pixi.sprites;
    const entities = [
      initial.entities.find(entity => entity.kind === 'planet')!,
      initial.entities.find(entity => entity.kind === 'station')!,
    ];
    entities.forEach(({ id, location }, index) => {
      const relative = snapshot.relativePositions[id]!;
      expect(relative).toEqual({
        x: location.position.x - snapshot.camera.x,
        y: location.position.y - snapshot.camera.y,
      });
      expect(Object.isFrozen(relative)).toBe(true);
      const { x, y } = worldToScreen(relative, { x: 0, y: 0 }, module.definition.viewport, snapshot.zoom);
      expect([planet, station][index].position.set).toHaveBeenLastCalledWith(x, y);
    });
    expect(view.captureStill()).not.toBeNull();
    rasterize();
    expect(source.getSnapshot()).toBe(snapshot);
    expect(notified).toHaveBeenCalledTimes(2);
    expect(store.getState().world).toBe(committed);
    view.destroy();
    view.destroy();
    view.render(1);
    expect(source.getSnapshot()).toBeNull();
    expect(notified).toHaveBeenCalledTimes(3);
    expect(notified.mock.results.at(-1)?.value).toBeNull();
    unsubscribe();
    publish(snapshot);
    expect(notified).toHaveBeenCalledTimes(3);
  });
  it('rasterizes at displayed size, handles DPR changes without resetting the scene and releases its observer', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 2 });
    pixi.load.mockImplementation(async (url: string) => url);
    let notify!: () => void;
    const disconnect = vi.fn(),
      observe = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          notify = callback;
        }
        observe = observe;
        disconnect = disconnect;
      }
    );
    const module = createRenderingFixture(demo, rules),
      store = createAppStore(module);
    store.getState().startGame('surveyor');
    let scale = 2;
    const host = {
      appendChild: vi.fn(),
      getBoundingClientRect: () => ({
        width: module.definition.viewport.width * scale,
        height: module.definition.viewport.height * scale,
      }),
    };
    const view = await createPixiGameView(host as unknown as HTMLElement, store, module.definition);
    expect(pixi.init.mock.calls[0]![0]).toMatchObject({ resolution: 4, antialias: true });
    expect(observe).toHaveBeenCalledWith(host);
    const app = pixi.applications[0],
      world = store.getState().world;
    scale = 1.5;
    notify();
    expect(app.renderer.resize).not.toHaveBeenCalled();
    view.render(0.5);
    expect(app.renderer.resize).toHaveBeenLastCalledWith(
      module.definition.viewport.width,
      module.definition.viewport.height,
      3
    );
    window.devicePixelRatio = 1;
    view.render(0.6);
    expect(app.renderer.resize).toHaveBeenLastCalledWith(
      module.definition.viewport.width,
      module.definition.viewport.height,
      1.5
    );
    expect(app.canvas.style).toEqual({ width: '100%', height: '100%' });
    expect(store.getState().world).toBe(world);
    view.destroy();
    view.destroy();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
  it('picks the last drawn interpolation even after a later tick, and rejects removed actors', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    pixi.load.mockImplementation(async (url: string) => url);
    const module = createRenderingFixture(
      {
        ...demo,
        starts: demo.starts.map(start => ({
          ...start,
          npcSpawn: { shipDefinitionId: 1, governmentId: 1, encounterId: 'station-patrol', seed: 7 },
        })),
      },
      rules
    );
    const store = createAppStore(module);
    store.getState().startGame('surveyor');
    let world = store.getState().world!;
    const npc = world.entities.find(entity => entity.kind === 'npc-ship')!;
    let selected: string | null = null;
    let publish!: Parameters<GameViewStateSource['subscribe']>[0];
    const source: GameViewStateSource = {
      getState: () => ({
        world,
        sessionRevision: 1,
        selectTarget: id => {
          selected = id;
        },
      }),
      subscribe: listener => {
        publish = listener;
        return () => {};
      },
    };
    const view = await createPixiGameView(
      { appendChild: vi.fn() } as unknown as HTMLElement,
      source,
      module.definition
    );
    const move = () => {
      world = {
        ...world,
        tick: world.tick + 1,
        entities: world.entities.map(entity =>
          entity.id === npc.id
            ? {
                ...entity,
                location: {
                  ...entity.location,
                  position: { ...entity.location.position, x: entity.location.position.x + 120 },
                },
              }
            : entity
        ),
      };
      publish({ world, sessionRevision: 1 });
    };
    move();
    view.render(0.5);
    const sprite = pixi.sprites[2];
    const [clientX, clientY] = sprite.position.set.mock.lastCall!;
    // A tick can publish between drawing and pointer delivery. Picking must
    // retain the frame the user saw, rather than resampling newer history.
    move();
    const handler = pixi.applications[0].canvas.addEventListener.mock.calls[0][1];
    handler({ button: 0, clientX, clientY });
    expect(selected).toBe(npc.id);
    world = { ...world, entities: world.entities.filter(entity => entity.id !== npc.id) };
    publish({ world, sessionRevision: 1 });
    handler({ button: 0, clientX, clientY });
    expect(selected).toBeNull();
    view.destroy();
  });
  it('ignores destination publication until the old scene is disposed, including a late initial load', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    pixi.load.mockImplementation(async (url: string) => url);
    const module = createRenderingFixture(bm1, bm1Rules);
    const store = createAppStore(module);
    store.getState().startGame('c2c-vulcan-acceptance');
    const view = await createPixiGameView({ appendChild: vi.fn() } as unknown as HTMLElement, store, module.definition);
    const count = pixi.sprites.length;
    store.getState().selectDestination({ destinationSystemId: 1 });
    expect(() => store.getState().travelToSelectedDestination()).not.toThrow();
    const arrival = store.getState().world!;
    store.getState().finishTravel(arrival);
    expect(pixi.sprites).toHaveLength(count);
    view.reset();
    view.destroy();

    store.getState().startGame('c2c-vulcan-acceptance');
    let release!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    pixi.load.mockImplementation(async (url: string) => {
      await gate;
      return url;
    });
    const lateView = createPixiGameView({ appendChild: vi.fn() } as unknown as HTMLElement, store, module.definition);
    store.getState().selectDestination({ destinationSystemId: 1 });
    const lateArrival = store.getState().travelToSelectedDestination()!;
    store.getState().finishTravel(lateArrival);
    release();
    const obsolete = await lateView;
    obsolete.destroy();
    expect(store.getState().world).toBe(lateArrival);
  });

  it('ignores a restored session even when its system and runtime IDs match', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    pixi.load.mockImplementation(async (url: string) => url);
    const authored = structuredClone(demo);
    authored.visuals.entities.find(visual => visual.entityDefinitionId === 3)!.image = 'assets/other-session.svg';
    const module = createRenderingFixture(
      {
        ...authored,
        starts: [
          ...authored.starts,
          {
            ...authored.starts[0],
            id: 'relief-survey',
            npcSpawn: {
              shipDefinitionId: 3,
              governmentId: 1,
              encounterId: 'station-patrol',
              seed: 7,
            },
          },
        ],
      },
      rules
    );
    const store = createAppStore(module);
    store.getState().startGame('relief-survey');
    const alternate = store.getState().captureSaveSnapshot();
    store.getState().startGame('surveyor');
    const view = await createPixiGameView({ appendChild: vi.fn() } as unknown as HTMLElement, store, module.definition);
    const count = pixi.sprites.length;
    expect(() => store.getState().restoreSaveSnapshot(alternate)).not.toThrow();
    expect(pixi.sprites).toHaveLength(count);
    view.destroy();
  });

  it('renders real lifecycle replacements in the current view and releases each dead binding', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    pixi.load.mockImplementation(async (url: string) => url);
    // Independent content exercises a real spawn rather than importing a world
    // whose actors already existed when the renderer was constructed.
    const authored = structuredClone(demo);
    Object.assign(authored.lifecycle, { spawnShipDefinitionIds: [1], maximumSpawnsPerDeath: 1 });
    authored.visuals.entities.find(visual => visual.entityDefinitionId === 1)!.image = 'assets/relief-kite.svg';
    const module = createRenderingFixture(authored, {
      ...rules,
      // This repeated binding-disposal fixture uses hull-only damage.
      // Keep its patrols peaceful so incoming hull hits do not terminate the
      // player midway through the three independently asserted replacements.
      decideNpcCombat: undefined,
      respondToPlayerShot: undefined,
      resolvePrimaryHit: ({ weapon, target }) => ({
        ...target.condition,
        hull: Math.max(0, target.condition.hull - weapon.baseDamage),
      }),
      resolveLifecycleHit: context => {
        const result = rules.resolveLifecycleHit!(context)!;
        if (context.actor.remainingStrength > 0) return result;
        return {
          ...result,
          spawns: [
            {
              definitionId: 1,
              position: { x: 90, y: 0 },
              rotationDegrees: 15,
              targetEntityId: context.planetEntityId,
              governmentId: context.system.governmentId!,
              raceId: 1,
              name: 'Survey relief',
            },
          ],
        };
      },
      validateGeneratedActor: () => true,
    });
    const store = createAppStore(module);
    store.getState().startGame('lifecycle-survey');
    const target = store.getState().world!.entities.find(entity => entity.kind === 'station')!;
    store.getState().selectTarget(target.id);
    const view = await createPixiGameView({ appendChild: vi.fn() } as unknown as HTMLElement, store, module.definition);
    const worldLayer = pixi.applications[0].stage.children[0].children[1];
    const deadStationSprite = pixi.sprites[1];
    const playerSprite = pixi.sprites[3];
    const loaded = pixi.load.mock.calls.length;
    Array.from({ length: 20 }).forEach(() =>
      store.getState().advanceWorld({
        accelerate: false,
        decelerate: false,
        turnLeft: false,
        turnRight: false,
        firePrimary: true,
      })
    );
    const replacement = store.getState().world!.entities.find(entity => entity.kind === 'npc-ship')!;
    expect(replacement).toBeDefined();
    expect(deadStationSprite.destroy).toHaveBeenCalledWith({ texture: false, textureSource: false });
    expect(worldLayer.children).not.toContain(deadStationSprite);
    const spawnedSprite = worldLayer.children.at(-2);
    expect(worldLayer.children.at(-1)).toBe(playerSprite);
    expect(spawnedSprite.texture).toBe('/game/assets/relief-kite.svg');
    store.getState().selectTarget(replacement.id);
    view.render(1);
    expect(spawnedSprite.visible).toBe(true);
    expect(spawnedSprite.width).toBe(40);
    expect(pixi.applications[0].stage.children[0].children[3].children[0].visible).toBe(true);
    expect(pixi.load).toHaveBeenCalledTimes(loaded);
    const count = worldLayer.children.length;
    store.getState().selectTarget(null);
    expect(worldLayer.children).toHaveLength(count);
    // Repeated actual NPC deaths must replace one sprite, not accumulate hidden
    // corpses or request another copy of a shared preloaded texture.
    Array.from({ length: 3 }).forEach(() => {
      const actor = store.getState().world!.entities.find(entity => entity.kind === 'npc-ship')!;
      const oldSprite = worldLayer.children.at(-2);
      store.getState().selectTarget(actor.id);
      const died = Array.from({ length: 200 }).some(() => {
        store
          .getState()
          .advanceWorld({ accelerate: false, decelerate: false, turnLeft: false, turnRight: false, firePrimary: true });
        return !store.getState().world!.entities.some(entity => entity.id === actor.id);
      });
      expect(died).toBe(true);
      expect(oldSprite.destroy).toHaveBeenCalledOnce();
      expect(worldLayer.children).not.toContain(oldSprite);
      expect(worldLayer.children).toHaveLength(count);
      expect(pixi.load).toHaveBeenCalledTimes(loaded);
    });
    view.destroy();
  });

  it('fails unavailable future-spawn artwork before creating a playable renderer', async () => {
    pixi.load.mockImplementation(async (url: string) => {
      if (url.endsWith('relief-kite.svg')) throw new Error('Replacement image unavailable');
      return url;
    });
    const authored = structuredClone(demo);
    Object.assign(authored.lifecycle, { spawnShipDefinitionIds: [1], maximumSpawnsPerDeath: 1 });
    authored.visuals.entities.find(visual => visual.entityDefinitionId === 1)!.image = 'assets/relief-kite.svg';
    const module = createRenderingFixture(authored, { ...rules, validateGeneratedActor: () => true });
    const store = createAppStore(module);
    // Player3 uses a different image, so ship1 is required only by the future
    // generation capability; it has not been instantiated in this world.
    store.getState().startGame('lifecycle-survey');
    await expect(
      createPixiGameView({ appendChild: vi.fn() } as unknown as HTMLElement, store, module.definition)
    ).rejects.toThrow('Replacement image unavailable');
    expect(pixi.applications).toHaveLength(0);
  });

  it('applies a player-only multiplier while a same-definition NPC keeps its full artwork', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    pixi.load.mockImplementation(async (url: string) => url);
    const module = createRenderingFixture(
      {
        ...demo,
        starts: demo.starts.map(start => ({
          ...start,
          npcSpawn: { shipDefinitionId: 1, governmentId: 1, encounterId: 'station-patrol', seed: 7 },
        })),
        visuals: {
          ...demo.visuals,
          entities: demo.visuals.entities.map(visual =>
            visual.entityDefinitionId === 1 ? { ...visual, scale: 0.5, playerScale: 0.25 } : visual
          ),
        },
      },
      rules
    );
    const store = createAppStore(module);
    store.getState().startGame('surveyor');
    const view = await createPixiGameView({ appendChild: vi.fn() } as unknown as HTMLElement, store, module.definition);
    const [, , npc, player] = pixi.sprites;
    expect(npc.width).toBe(20);
    expect(npc.height).toBe(24);
    expect(player.width).toBe(5);
    expect(player.height).toBe(6);
    const npcEntity = store.getState().world!.entities.find(entity => entity.kind === 'npc-ship')!;
    store.getState().selectTarget(npcEntity.id);
    view.render(1);
    const ring = pixi.applications[0].stage.children[0].children[3].children[0];
    expect(ring.scale.set).toHaveBeenLastCalledWith(20);
    store
      .getState()
      .advanceWorld({ accelerate: false, decelerate: false, turnLeft: false, turnRight: false, zoomOut: true });
    view.render(1);
    expect(npc.width).toBeCloseTo(20 / 1.5);
    expect(player.width).toBeCloseTo(5 / 1.5);
    view.destroy();
  });

  it('keeps scaled player and station artwork consistent through camera zoom', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    pixi.load.mockImplementation(async (url: string) => url);
    const module = createRenderingFixture(
      {
        ...demo,
        visuals: { ...demo.visuals, entities: demo.visuals.entities.map(visual => ({ ...visual, scale: 0.5 })) },
      },
      rules
    );
    const store = createAppStore(module);
    store.getState().startGame('surveyor');
    const view = await createPixiGameView({ appendChild: vi.fn() } as unknown as HTMLElement, store, module.definition);
    const [, station, player] = pixi.sprites;
    expect(station.width).toBe(32);
    expect(player.width).toBe(20);
    expect(player.height).toBe(24);
    store
      .getState()
      .advanceWorld({ accelerate: false, decelerate: false, turnLeft: false, turnRight: false, zoomOut: true });
    view.render(1);
    expect(station.width).toBeCloseTo(32 / 1.5);
    expect(player.width).toBeCloseTo(20 / 1.5);
    expect(player.height).toBeCloseTo(24 / 1.5);
    view.destroy();
  });

  it('captures a replacement cover including the player without changing the world', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 2 });
    pixi.load.mockImplementation(async (url: string) => url);
    const module = createRenderingFixture(demo, rules);
    const store = createAppStore(module);
    store.getState().startGame('surveyor');
    const world = store.getState().world;
    const view = await createPixiGameView({ appendChild: vi.fn() } as unknown as HTMLElement, store, module.definition);
    const [, station, player] = pixi.sprites;
    view.setPlayerVisible(true);
    pixi.extract.mockImplementation(options => {
      expect(options).toMatchObject({ resolution: 1, frame: { x: 0, y: 0, width: 720, height: 480 } });
      expect(player.visible).toBe(true);
      return { toDataURL: () => 'data:image/png;base64,fixture' };
    });
    const stationVisibility = station.visible;
    expect(view.captureStill()).not.toBeNull();
    expect(player.visible).toBe(true);
    expect(station.visible).toBe(stationVisibility);
    expect(pixi.extract).toHaveBeenCalledTimes(1);
    expect(store.getState().world).toBe(world);
    pixi.extract.mockImplementation(() => {
      throw new Error('context lost');
    });
    expect(() => view.captureStill()).toThrow('context lost');
    expect(player.visible).toBe(true);
    view.destroy();
    expect(view.captureStill()).toBeNull();
  });
  it('replaces only player paint while preserving the world and restores it without simulation changes', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    pixi.load.mockImplementation(async (url: string) => url);
    const module = createRenderingFixture(demo, rules);
    const store = createAppStore(module);
    store.getState().startGame('surveyor');
    const world = store.getState().world;
    const view = await createPixiGameView({ appendChild: vi.fn() } as unknown as HTMLElement, store, module.definition);
    const [planet, station, player] = pixi.sprites;
    const planetVisibility = planet.visible;
    const stationVisibility = station.visible;
    view.setPlayerVisible(false);
    view.render(0.5);
    expect(player.visible).toBe(false);
    expect(planet.visible).toBe(planetVisibility);
    expect(station.visible).toBe(stationVisibility);
    expect(store.getState().world).toBe(world);
    view.setPlayerVisible(true);
    expect(player.visible).toBe(true);
    expect(store.getState().world).toBe(world);
    view.destroy();
  });
  it('loads both assets, scales the planet, tracks movement and unsubscribes on disposal', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    pixi.load.mockImplementation(async (url: string) => url);
    const module = createRenderingFixture(demo, rules);
    const store = createAppStore(module);
    store.getState().startGame('surveyor');
    const host = { appendChild: vi.fn() };
    const view = await createPixiGameView(host as unknown as HTMLElement, store, module.definition);
    expect(pixi.load.mock.calls.map(call => call[0])).toEqual([
      '/game/assets/ships/survey-kite.svg',
      '/game/assets/planets/quiet-reach.svg',
      '/game/assets/stations/field-observatory.svg',
      '/game/assets/effects/marker-bolt.svg',
      '/game/assets/effects/survey-ring.svg',
      '/game/assets/effects/survey-tether.svg',
    ]);
    const [planet, station, player] = pixi.sprites;
    expect(planet.width).toBeCloseTo(86.4);
    expect(planet.height).toBeCloseTo(86.4);
    expect(planet.anchor.set).toHaveBeenCalledWith(0.5, 0.5);
    expect(planet.position.set).toHaveBeenLastCalledWith(520, 150);
    expect(station.position.set).toHaveBeenLastCalledWith(760, 30);
    expect(station.width).toBe(64);
    expect(station.rotation).toBeCloseTo((15 * Math.PI) / 180);
    expect(player.position.set).toHaveBeenLastCalledWith(360, 240);
    const starContainer = pixi.applications[0].stage.children[0].children[0].children[0];
    expect(starContainer.children).toHaveLength(demo.starField.stars.length);
    const star = starContainer.children[0];
    expect(star.position.set).toHaveBeenLastCalledWith(40, 30);
    store.getState().advanceWorld({ accelerate: true, decelerate: false, turnLeft: false, turnRight: false });
    view.render(0);
    expect(planet.position.set).toHaveBeenLastCalledWith(520, 150);
    view.render(0.5);
    expect(star.position.set).toHaveBeenLastCalledWith(40, 30.0375);
    expect(planet.position.set).toHaveBeenLastCalledWith(520, 150.25);
    expect(station.position.set).toHaveBeenLastCalledWith(760, 30.25);
    view.render(1);
    expect(star.position.set).toHaveBeenLastCalledWith(40, 30.075);
    expect(planet.position.set).toHaveBeenLastCalledWith(520, 150.5);
    expect(station.position.set).toHaveBeenLastCalledWith(760, 30.5);
    const calls = station.position.set.mock.calls.length;
    view.reset();
    expect(star.position.set).toHaveBeenLastCalledWith(40, 30.075);
    const starCalls = star.position.set.mock.calls.length;
    const stationCallsAfterReset = station.position.set.mock.calls.length;
    view.destroy();
    view.destroy();
    store.getState().advanceWorld({ accelerate: true, decelerate: false, turnLeft: false, turnRight: false });
    expect(stationCallsAfterReset).toBe(calls + 1);
    expect(station.position.set).toHaveBeenCalledTimes(stationCallsAfterReset);
    expect(star.position.set).toHaveBeenCalledTimes(starCalls);
    expect(pixi.applications[0].destroy).toHaveBeenCalledWith(
      { removeView: true },
      { children: true, texture: false, textureSource: false }
    );
    expect(pixi.applications[0].destroy).toHaveBeenCalledTimes(1);
  });

  it('composes station and NPC sprites with shared transforms but explicit layer and visual differences', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    pixi.load.mockImplementation(async (url: string) => url);
    const authored = structuredClone(demo) as typeof demo & {
      starts: Array<
        (typeof demo.starts)[number] & {
          npcSpawn?: { shipDefinitionId: number; encounterId: string; seed: number };
        }
      >;
    };
    authored.starts[0]!.npcSpawn = { shipDefinitionId: 1, governmentId: 1, encounterId: 'station-patrol', seed: 7 };
    authored.visuals.entities[0]!.pivot.x = 0.25;
    authored.visuals.entities[0]!.pivot.y = 0.75;
    const module = createRenderingFixture(authored, rules);
    const store = createAppStore(module);
    store.getState().startGame('surveyor');
    const view = await createPixiGameView({ appendChild: vi.fn() } as unknown as HTMLElement, store, module.definition);

    const [planet, station, npc, player] = pixi.sprites;
    const scene = pixi.applications[0].stage.children[0];
    const [backgroundLayer, worldLayer, effectLayer, overlayLayer] = scene.children;
    const starField = backgroundLayer.children[0];
    const ring = overlayLayer.children[0];
    expect(scene.children).toEqual([backgroundLayer, worldLayer, effectLayer, overlayLayer]);
    expect(backgroundLayer.children).toEqual([starField]);
    expect(worldLayer.children).toEqual([planet, station, npc, player]);
    expect(effectLayer.children).toHaveLength(1);
    expect(effectLayer.children[0].children).toEqual([]);
    expect(overlayLayer.children).toEqual([ring]);
    expect(station.anchor.set).toHaveBeenCalledWith(0.5, 0.5);
    expect(npc.anchor.set).toHaveBeenCalledWith(0.25, 0.75);
    expect(station.width).toBe(64);
    expect(npc.width).toBe(40);
    expect(station.rotation).toBeCloseTo((15 * Math.PI) / 180);
    expect(npc.rotation).toBe(0);
    expect(npc.position.set).toHaveBeenLastCalledWith(432, 288);

    const npcEntity = store.getState().world!.entities.find(entity => entity.kind === 'npc-ship')!;
    store.getState().selectTarget(npcEntity.id);
    view.render(1);
    expect(ring.position.set).toHaveBeenLastCalledWith(432, 288);
    expect(ring.scale.set).toHaveBeenLastCalledWith(32);

    store.getState().advanceWorld({ accelerate: false, decelerate: false, turnLeft: false, turnRight: false });
    view.render(0.5);
    expect(npc.position.set).toHaveBeenLastCalledWith(432, 287.5);
    expect(station.position.set).toHaveBeenLastCalledWith(760, 30);
    view.destroy();
  });

  it('keeps stars below world objects and presents the recovered BM1 phaser for eight committed frames', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    pixi.load.mockImplementation(async (url: string) => url);
    // Layering and phaser presentation are isolated from the random visit
    // population, whose ships would reorder preloads and sprite indices.
    // The test-authored seeded Runabout is the one NPC sprite and phaser target.
    const module = createRenderingFixture(withSeededRunabout(bm1), { ...bm1Rules, createVisitEncounter: undefined });
    const store = createAppStore(module);
    store.getState().startGame('earth-officer');
    const view = await createPixiGameView({ appendChild: vi.fn() } as unknown as HTMLElement, store, module.definition);

    expect(pixi.load.mock.calls.map(call => call[0])).toEqual([
      ...new Set([
        '/game/assets/ships/saber-class.png',
        '/game/assets/planets/earth.png',
        ...bm1.systems
          .find(system => system.id === 1)!
          .stations.map(
            station =>
              '/game/' +
              bm1.visuals.entities.find(visual => visual.entityDefinitionId === station.structureDefinitionId)!.image
          ),
        '/game/assets/ships/danube-runabout.png',
        // A declared construction-site visual is always preloaded, so a site
        // created mid-visit never waits on an asynchronous texture load.
        '/game/' + bm1.visuals.constructionSite!.image,
        ...bm1.visuals.constructionSite!.animation.artwork.map(art => '/game/' + art.image),
        ...bm1.visuals.weaponBeams.flatMap(beam => [
          '/game/' + beam.image,
          ...(beam.frames?.flatMap(frame => frame.layers.map(layer => '/game/' + layer.image)) ?? []),
        ]),
        ...bm1.visuals.weaponProjectiles.flatMap(visual => [
          '/game/' + visual.image,
          ...visual.impactFrames.map(frame => '/game/' + frame.image),
        ]),
        ...bm1.visuals.specialEffects.flatMap(visual => [...visual.layers.map(layer => '/game/' + layer.image)]),
        ...bm1.visuals.shieldFlash.entities.flatMap(entry => (entry.artwork ? ['/game/' + entry.artwork.image] : [])),
        '/game/' + bm1.visuals.departure.flash.image,
        ...bm1.lifecycle.spawnShipDefinitionIds.map(
          id => '/game/' + bm1.visuals.entities.find(visual => visual.entityDefinitionId === id)!.image
        ),
      ]),
    ]);
    const scene = pixi.applications[0].stage.children[0];
    const [backgroundLayer, worldLayer, effectLayer, overlayLayer] = scene.children;
    const planet = pixi.sprites[0];
    const stations = pixi.sprites.slice(1, 17);
    const [npc, player, beam] = pixi.sprites.slice(17);
    expect(stations).toHaveLength(16);
    expect(backgroundLayer.children).toHaveLength(1);
    // Damage-mask stencils share the world layer; artwork order is unchanged
    // and each masked actor sprite (stations, NPC, player) owns one stencil.
    expect(worldLayer.children.filter((child: unknown) => pixi.sprites.includes(child))).toEqual([
      planet,
      ...stations,
      npc,
      player,
    ]);
    const stencils = worldLayer.children.filter((child: unknown) => !pixi.sprites.includes(child));
    expect(stencils).toHaveLength(stations.length + 2);
    expect([...stations, npc, player].map((sprite: { mask?: unknown }) => stencils.includes(sprite.mask))).toEqual(
      Array(stations.length + 2).fill(true)
    );
    expect((planet as { mask?: unknown }).mask).toBeUndefined();
    expect(effectLayer.children).toContain(beam);
    expect(effectLayer.children.filter((child: unknown) => pixi.sprites.includes(child))).toHaveLength(
      3 *
        bm1.visuals.weaponBeams.reduce(
          (count, beam) => count + Math.max(1, ...(beam.frames?.map(frame => frame.layers.length) ?? [])),
          0
        )
    );
    expect(overlayLayer.children).toHaveLength(1);
    expect(beam.visible).toBe(false);
    expect(beam.anchor.set).toHaveBeenCalledWith(
      bm1.visuals.weaponBeams[0]!.pivot.x,
      bm1.visuals.weaponBeams[0]!.pivot.y
    );

    const idle = { accelerate: false, decelerate: false, turnLeft: false, turnRight: false };
    const npcEntity = store.getState().world!.entities.find(entity => entity.kind === 'npc-ship')!;
    store.getState().selectTarget(npcEntity.id);
    Array.from({ length: 8 }).forEach(() => store.getState().advanceWorld(idle));
    store.getState().advanceWorld({ ...idle, firePrimary: true });
    expect(store.getState().world!.entities.find(entity => entity.kind === 'player-ship')!.armament.shotSequence).toBe(
      1
    );
    view.render(1);
    expect(beam.visible).toBe(true);
    expect(beam.position.set).toHaveBeenLastCalledWith(298.6, 195.5);
    expect(beam.width).toBeGreaterThan(0);
    expect(beam.height).toBeCloseTo(bm1.visuals.weaponBeams[0]!.logicalSize.height);
    expect(Number.isFinite(beam.rotation)).toBe(true);

    Array.from({ length: 7 }).forEach(() => store.getState().advanceWorld(idle));
    view.render(1);
    expect(beam.visible).toBe(true);
    store.getState().advanceWorld(idle);
    view.render(1);
    expect(beam.visible).toBe(false);
    view.destroy();
  });

  it('rejects a missing planet image before allocating or attaching a renderer', async () => {
    pixi.load.mockImplementation(async (url: string) => {
      if (url.includes('quiet-reach')) throw new Error('Missing planet image');
      return url;
    });
    const module = createRenderingFixture(demo, rules);
    const store = createAppStore(module);
    store.getState().startGame('surveyor');
    const host = { appendChild: vi.fn() };
    await expect(createPixiGameView(host as unknown as HTMLElement, store, module.definition)).rejects.toThrow(
      'Missing planet image'
    );
    expect(host.appendChild).not.toHaveBeenCalled();
    expect(pixi.applications).toHaveLength(0);
  });

  it('releases constructor-owned state when renderer initialization rejects', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    pixi.load.mockImplementation(async (url: string) => url);
    pixi.init.mockRejectedValueOnce(new Error('Renderer initialization failed'));
    const module = createRenderingFixture(demo, rules);
    const store = createAppStore(module);
    store.getState().startGame('surveyor');
    const host = { appendChild: vi.fn() };

    await expect(createPixiGameView(host as unknown as HTMLElement, store, module.definition)).rejects.toThrow(
      'Renderer initialization failed'
    );
    expect(host.appendChild).not.toHaveBeenCalled();
    expect(pixi.applications[0].stage.destroy).toHaveBeenCalledWith({
      children: true,
      texture: false,
      textureSource: false,
    });
    expect(pixi.applications[0].destroy).not.toHaveBeenCalled();
  });

  it('destroys a renderer allocated before a later initialization step rejects', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    pixi.load.mockImplementation(async (url: string) => url);
    pixi.init.mockImplementationOnce(function (this: { renderer?: object }) {
      this.renderer = {};
      return Promise.reject(new Error('Renderer plugin failed'));
    });
    const module = createRenderingFixture(demo, rules);
    const store = createAppStore(module);
    store.getState().startGame('surveyor');

    await expect(
      createPixiGameView({ appendChild: vi.fn() } as unknown as HTMLElement, store, module.definition)
    ).rejects.toThrow('Renderer plugin failed');
    expect(pixi.applications[0].destroy).toHaveBeenCalledWith(
      { removeView: true },
      { children: true, texture: false, textureSource: false }
    );
    expect(pixi.applications[0].destroy).toHaveBeenCalledTimes(1);
    expect(pixi.applications[0].stage.destroy).not.toHaveBeenCalled();
  });

  it('destroys an initialized application when subsequent view setup rejects', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    pixi.load.mockImplementation(async (url: string) => url);
    const module = createRenderingFixture(demo, rules);
    const store = createAppStore(module);
    store.getState().startGame('surveyor');
    const host = {
      appendChild: vi.fn(() => {
        throw new Error('Host attachment failed');
      }),
    };

    await expect(createPixiGameView(host as unknown as HTMLElement, store, module.definition)).rejects.toThrow(
      'Host attachment failed'
    );
    expect(pixi.applications[0].destroy).toHaveBeenCalledWith(
      { removeView: true },
      { children: true, texture: false, textureSource: false }
    );
    expect(pixi.applications[0].destroy).toHaveBeenCalledTimes(1);
  });

  it('releases a subscription and attempted listener when late setup rejects', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    pixi.load.mockImplementation(async (url: string) => url);
    pixi.init.mockImplementationOnce(function (this: {
      canvas: {
        addEventListener: ReturnType<typeof vi.fn>;
        removeEventListener: ReturnType<typeof vi.fn>;
      };
    }) {
      this.canvas.addEventListener.mockImplementationOnce(() => {
        throw new Error('Listener setup failed');
      });
      this.canvas.removeEventListener.mockImplementationOnce(() => {
        throw new Error('Listener cleanup failed');
      });
    });
    const module = createRenderingFixture(demo, rules);
    const store = createAppStore(module);
    store.getState().startGame('surveyor');
    const unsubscribe = vi.fn(() => {
      throw new Error('Subscription cleanup failed');
    });
    const stateSource: GameViewStateSource = {
      getState: store.getState,
      subscribe: vi.fn(() => unsubscribe),
    };

    await expect(
      createPixiGameView({ appendChild: vi.fn() } as unknown as HTMLElement, stateSource, module.definition)
    ).rejects.toThrow('Listener setup failed');
    const application = pixi.applications[0];
    const attemptedListener = application.canvas.addEventListener.mock.calls[0][1];
    expect(application.canvas.removeEventListener).toHaveBeenCalledWith('pointerdown', attemptedListener);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(application.destroy).toHaveBeenCalledTimes(1);
  });

  it('scales world sprites at the selected zoom while keeping the player anchored', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    pixi.load.mockImplementation(async (url: string) => url);
    const module = createRenderingFixture(demo, rules);
    const store = createAppStore(module);
    store.getState().startGame('surveyor');
    const view = await createPixiGameView({ appendChild: vi.fn() } as unknown as HTMLElement, store, module.definition);
    store.getState().advanceWorld({
      accelerate: false,
      decelerate: false,
      turnLeft: false,
      turnRight: false,
      zoomOut: true,
    });
    view.render(1);
    const [planet, station, player] = pixi.sprites;
    expect(store.getState().world!.cameraZoom).toBe(1.5);
    expect(planet.width).toBeCloseTo(86.4 / 1.5);
    expect(station.width).toBeCloseTo(64 / 1.5);
    expect(player.width).toBeCloseTo(demo.visuals.entities[0]!.nativeSize.width / 1.5);
    expect(player.position.set).toHaveBeenLastCalledWith(360, 240);
    expect(planet.position.set).toHaveBeenLastCalledWith(360 + 160 / 1.5, 240 - 90 / 1.5);
    view.destroy();
  });

  it('rejects a missing station image before allocating or attaching a renderer', async () => {
    pixi.load.mockImplementation(async (url: string) => {
      if (url.includes('field-observatory')) throw new Error('Missing station image');
      return url;
    });
    const module = createRenderingFixture(demo, rules);
    const store = createAppStore(module);
    store.getState().startGame('surveyor');
    const host = { appendChild: vi.fn() };
    await expect(createPixiGameView(host as unknown as HTMLElement, store, module.definition)).rejects.toThrow(
      'Missing station image'
    );
    expect(host.appendChild).not.toHaveBeenCalled();
    expect(pixi.applications).toHaveLength(0);
  });

  it('disposes the old station sprite before a restarted scene creates its own', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    pixi.load.mockImplementation(async (url: string) => url);
    const module = createRenderingFixture(demo, rules);
    const store = createAppStore(module);
    const host = { appendChild: vi.fn() };
    store.getState().startGame('surveyor');
    const first = await createPixiGameView(host as unknown as HTMLElement, store, module.definition);
    const oldStation = pixi.sprites[1];
    first.destroy();
    expect(pixi.applications[0].destroy).toHaveBeenCalledTimes(1);

    store.getState().returnToMenu();
    store.getState().startGame('surveyor');
    const second = await createPixiGameView(host as unknown as HTMLElement, store, module.definition);
    const newStation = pixi.sprites[4];
    expect(newStation).not.toBe(oldStation);
    expect(newStation.position.set).toHaveBeenLastCalledWith(760, 30);
    expect(host.appendChild).toHaveBeenCalledTimes(2);
    second.destroy();
    expect(pixi.applications[1].destroy).toHaveBeenCalledTimes(1);
  });

  it('owns an independent module backdrop in the scene and terminal capture, before stars and actors', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    pixi.load.mockImplementation(async (url: string) => url);
    pixi.extract.mockReturnValue({ toDataURL: () => 'data:image/png;base64,independent-scene' });
    const module = createRenderingFixture(demo, rules),
      store = createAppStore(module);
    store.getState().startGame('surveyor');
    const view = await createPixiGameView(
      { appendChild: vi.fn() } as unknown as HTMLElement,
      store,
      module.definition,
      { backgroundImage: '/game/assets/independent-backdrop.svg' }
    );
    const background = pixi.applications[0].stage.children[0].children[0].children[0];
    expect(background.texture).toBe('/game/assets/independent-backdrop.svg');
    expect(background.width).toBe(module.definition.viewport.width);
    expect(background.height).toBe(module.definition.viewport.height);
    view.captureStill();
    expect(pixi.extract).toHaveBeenCalled();
    expect(pixi.extract.mock.calls.at(-1)![0].target.children[0].children[0].children[0]).toBe(background);
    view.destroy();
    expect(pixi.applications[0].destroy).toHaveBeenCalledTimes(1);
  });

  it.each([{ accelerate: true }, { accelerate: false }])(
    'tracks the advancing world beneath a hidden departing player and holds only a frozen world (%j)',
    async ({ accelerate }) => {
      vi.stubGlobal('window', { devicePixelRatio: 1 });
      pixi.load.mockImplementation(async (url: string) => url);
      const module = createRenderingFixture(demo, rules),
        store = createAppStore(module);
      store.getState().startGame('surveyor');
      const view = await createPixiGameView(
        { appendChild: vi.fn() } as unknown as HTMLElement,
        store,
        module.definition,
        {}
      );
      const controls = { accelerate, decelerate: false, turnLeft: false, turnRight: false };
      store.getState().advanceWorld(controls);
      store.getState().advanceWorld(controls);
      view.render(0.5, { worldFrozen: false });
      const planet = pixi.applications[0].stage.children[0].children[1].children[0];
      const beforeHide = planet.position.set.mock.calls.at(-1);
      // Hiding the departing player redraws the displayed fraction, never a snap.
      view.setPlayerVisible(false);
      expect(planet.position.set.mock.calls.at(-1)).toEqual(beforeHide);
      // The departure no longer freezes the world: real ticks move the scene.
      store.getState().advanceWorld(controls);
      view.render(0.5, { worldFrozen: false });
      const departing = planet.position.set.mock.calls.at(-1);
      if (accelerate) expect(departing[1]).not.toBe(beforeHide[1]);
      if (!accelerate) expect(departing).toEqual(beforeHide);
      // A committed arrival freezes the world; the displayed fraction holds.
      view.render(0.9, { worldFrozen: true });
      const frozen = planet.position.set.mock.calls.at(-1);
      view.render(0.1, { worldFrozen: true });
      expect(planet.position.set.mock.calls.at(-1)).toEqual(frozen);
      expect(frozen).toEqual(departing);
      view.destroy();
    }
  );

  it('rejects unavailable background artwork before allocating a canvas', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    pixi.load.mockImplementation(async (url: string) => {
      if (url.endsWith('missing-backdrop.svg')) throw Error('Background unavailable');
      return url;
    });
    const module = createRenderingFixture(demo, rules),
      store = createAppStore(module);
    store.getState().startGame('surveyor');
    const host = { appendChild: vi.fn() };
    await expect(
      createPixiGameView(host as unknown as HTMLElement, store, module.definition, {
        backgroundImage: '/game/assets/missing-backdrop.svg',
      })
    ).rejects.toThrow('Background unavailable');
    expect(host.appendChild).not.toHaveBeenCalled();
    expect(pixi.applications).toHaveLength(0);
  });

  it.each([1, 2 / 3])(
    'routes a zoomed station click at display scale %s through world selection and removes its listener',
    async displayScale => {
      vi.stubGlobal('window', { devicePixelRatio: 1 });
      pixi.load.mockImplementation(async (url: string) => url);
      const module = createRenderingFixture(demo, rules);
      const store = createAppStore(module);
      store.getState().startGame('surveyor');
      const view = await createPixiGameView(
        { appendChild: vi.fn() } as unknown as HTMLElement,
        store,
        module.definition
      );
      const canvas = pixi.applications[0].canvas;
      const left = 40;
      const top = 25;
      canvas.getBoundingClientRect.mockReturnValue({
        left,
        top,
        width: 720 * displayScale,
        height: 480 * displayScale,
      });
      const handler = canvas.addEventListener.mock.calls.find((call: unknown[]) => call[0] === 'pointerdown')![1];
      store
        .getState()
        .advanceWorld({ accelerate: false, decelerate: false, turnLeft: false, turnRight: false, zoomOut: true });
      view.render(1);
      handler({
        button: 0,
        clientX: left + (360 + 400 / 1.5) * displayScale,
        clientY: top + (240 - 210 / 1.5) * displayScale,
      });
      expect(store.getState().world!.selectedTargetEntityId).toBe('entity-3');
      view.render(1);
      const ring = pixi.applications[0].stage.children[0].children.at(-1).children[0];
      expect(ring.visible).toBe(true);
      expect(ring.position.set).toHaveBeenLastCalledWith(360 + 400 / 1.5, 240 - 210 / 1.5);
      handler({ button: 0, clientX: left + 20 * displayScale, clientY: top + 20 * displayScale });
      expect(store.getState().world!.selectedTargetEntityId).toBeNull();
      view.destroy();
      expect(canvas.removeEventListener).toHaveBeenCalledWith('pointerdown', handler);
    }
  );

  it('reports the Shift state of a click without giving it a meaning of its own', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    pixi.load.mockImplementation(async (url: string) => url);
    const module = createRenderingFixture(demo, rules);
    const store = createAppStore(module);
    store.getState().startGame('surveyor');
    const onActivate = vi.fn();
    const view = await createPixiGameView(
      { appendChild: vi.fn() } as unknown as HTMLElement,
      store,
      module.definition,
      {
        onActivate,
      }
    );
    const canvas = pixi.applications[0].canvas;
    canvas.getBoundingClientRect.mockReturnValue({ left: 0, top: 0, width: 720, height: 480 });
    const handler = canvas.addEventListener.mock.calls.find((call: unknown[]) => call[0] === 'pointerdown')![1];
    store
      .getState()
      .advanceWorld({ accelerate: false, decelerate: false, turnLeft: false, turnRight: false, zoomOut: true });
    view.render(1);
    const station = { button: 0, clientX: 360 + 400 / 1.5, clientY: 240 - 210 / 1.5 };
    handler({ ...station, shiftKey: true });
    expect(onActivate).toHaveBeenLastCalledWith({
      id: 'entity-3',
      kind: 'station',
      selectedBefore: false,
      shiftKey: true,
    });
    expect(store.getState().world!.selectedTargetEntityId).toBe('entity-3');
    // A second Shift-click keeps the selection; the module decides whether it
    // clears the target.
    handler({ ...station, shiftKey: true });
    expect(onActivate).toHaveBeenLastCalledWith({
      id: 'entity-3',
      kind: 'station',
      selectedBefore: true,
      shiftKey: true,
    });
    expect(store.getState().world!.selectedTargetEntityId).toBe('entity-3');
    handler({ ...station, shiftKey: false });
    expect(onActivate).toHaveBeenLastCalledWith({
      id: 'entity-3',
      kind: 'station',
      selectedBefore: true,
      shiftKey: false,
    });
    view.destroy();
  });
});

describe('module scene layer attachment', () => {
  it.each([undefined, '#123456'])(
    'allows absent background artwork with clear color %s and independent stars',
    async clearColor => {
      vi.stubGlobal('window', { devicePixelRatio: 1 });
      pixi.load.mockImplementation(async (url: string) => ({ url, orig: { width: 10, height: 10 } }));
      const game = createRenderingFixture(demo, rules);
      const store = createAppStore(game);
      store.getState().startGame('surveyor');
      const presentation = createPixiSpatialPresentation(game.definition, {
        backgroundImageForSystem: () => undefined,
        ...(clearColor ? { clearColor } : {}),
      });
      const prepared = await presentation.prepareScene({
        world: store.getState().world!,
        sessionRevision: store.getState().sessionRevision,
        generation: 1,
        cosmeticSeed: 1,
        signal: new AbortController().signal,
      });
      const view = await prepared.attach({
        host: { appendChild: vi.fn() } as unknown as HTMLElement,
        source: store,
        intents: { selectTarget() {}, activate() {} },
      });
      expect(pixi.init).toHaveBeenLastCalledWith(expect.objectContaining({ background: clearColor ?? '#020713' }));
      const scene = pixi.applications.at(-1).stage.children[0];
      // Omission removes artwork, not the star container or world actors.
      expect(scene.children[0].children).toHaveLength(1);
      expect(scene.children[1].children.length).toBeGreaterThan(0);
      view.dispose();
      prepared.dispose();
      presentation.dispose();
    }
  );

  it('leases neutral art and owns layer input before combat picking, captures and teardown', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    pixi.load.mockImplementation(async (url: string) => ({ url, orig: { width: 10, height: 10 } }));
    const game = createRenderingFixture(demo, rules);
    const store = createAppStore(game);
    store.getState().startGame('surveyor');
    const world = store.getState().world!;
    const draw = vi.fn(),
      reset = vi.fn(),
      dispose = vi.fn();
    const pointer = vi.fn(() => true);
    let decoration!: Parameters<PixiSceneLayerPreparation['create']>[0]['container'];
    const create = vi.fn<PixiSceneLayerPreparation['create']>(({ container }) => {
      decoration = container;
      container.addChild(new Sprite({} as Texture));
      return { render: draw, reset, dispose, pointer };
    });
    const presentation = createPixiSpatialPresentation(game.definition, {
      backgroundImageForSystem: () => '/neutral-background.png',
      sceneLayer: () => ({ assets: ['/neutral-emblem.png'], create }),
    });
    const prepared = await presentation.prepareScene({
      world,
      sessionRevision: store.getState().sessionRevision,
      generation: 1,
      cosmeticSeed: 1,
      signal: new AbortController().signal,
    });
    expect(pixi.load).toHaveBeenCalledWith('/neutral-emblem.png');
    const selectTarget = vi.fn(),
      activate = vi.fn();
    const view = await prepared.attach({
      host: { appendChild: vi.fn() } as unknown as HTMLElement,
      source: store,
      intents: { selectTarget, activate },
    });
    expect(create).toHaveBeenCalledOnce();
    expect(draw).toHaveBeenLastCalledWith(expect.objectContaining({ world, alpha: 1, display: true }));
    const application = pixi.applications.at(-1);
    const down = application.canvas.addEventListener.mock.calls.find(([kind]: [string]) => kind === 'pointerdown')[1];
    const event = { button: 0, pointerId: 1, clientX: 360, clientY: 240 };
    down(event);
    expect(pointer).toHaveBeenLastCalledWith('pointerdown', { x: 360, y: 240 }, event);
    expect(selectTarget).not.toHaveBeenCalled();
    expect(activate).not.toHaveBeenCalled();
    pointer.mockReturnValue(false);
    down(event);
    expect(selectTarget).toHaveBeenCalledOnce();
    expect(pointer.mock.invocationCallOrder[0]).toBeLessThan(selectTarget.mock.invocationCallOrder[0]!);
    view.render(0.35);
    view.render(0.9, { worldFrozen: true });
    expect(draw.mock.lastCall?.[0].alpha).toBe(0.35);
    view.render(0.2, { worldFrozen: false });
    expect(reset).toHaveBeenCalledWith(world);
    pixi.extract.mockImplementation(({ target }) => {
      expect(target.children[0].children).toContain(decoration);
      expect(draw.mock.lastCall?.[0].display).toBe(false);
      return { toDataURL: () => 'data:image/png;base64,neutral' };
    });
    expect(view.captureStill?.()).not.toBeNull();
    view.dispose();
    view.dispose();
    expect(dispose).toHaveBeenCalledOnce();
    expect(application.canvas.removeEventListener).toHaveBeenCalledTimes(5);
    prepared.dispose();
    await Promise.resolve();
    await Promise.resolve();
    expect(pixi.unload).toHaveBeenCalledWith('/neutral-emblem.png');
    presentation.dispose();
  });
});
