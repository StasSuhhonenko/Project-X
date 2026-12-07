/** Lifecycle and rendering-rate checks use independent authored content. */
import { describe, expect, it } from 'vitest';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { StarFieldDefinitionSchema } from '../../src/content/schemas/star-field';
import {
  advanceStar,
  createStarFieldHandoff,
  createStarFieldHistory,
} from '../../src/rendering/pixi/star-field-history';
import { createRenderingFixture, demoRenderingSource as demo } from '../fixtures/rendering-module';

const module = createRenderingFixture(demo, rules);
const controls = { accelerate: true, decelerate: false, turnLeft: false, turnRight: false };
const setup = () => {
  const store = createAppStore(module);
  store.getState().startGame('surveyor');
  const definition = StarFieldDefinitionSchema.parse({
    ...demo.starField,
    boundary: 'random-edge',
    stars: [{ ...demo.starField.stars[0], position: { x: 4, y: 479.99 } }],
  });
  const history = createStarFieldHistory(definition, module.definition.viewport, store.getState().world!);
  store.subscribe(state => {
    if (state.world) history.advance(state.world);
  });
  return { store, history };
};

describe('star presentation history', () => {
  it('snaps respawns without sweeping across the viewport and then interpolates normal motion', () => {
    const { store, history } = setup();
    store.getState().advanceWorld(controls);
    const respawn = history.sample(1)[0]!;
    expect(respawn).toMatchObject({ y: 0, respawned: true });
    expect(history.sample(0)[0]).toEqual(respawn);
    expect(history.sample(0.5)[0]).toEqual(respawn);
    store.getState().advanceWorld(controls);
    expect(history.sample(0)[0]!.y).toBe(0);
    expect(history.sample(0.5)[0]!.y).toBeCloseTo(0.075);
    expect(history.sample(1)[0]!.y).toBeCloseTo(0.15);
  });

  it('keeps random outcomes independent of display sampling and duplicate notifications', () => {
    const first = setup();
    const second = setup();
    Array.from({ length: 1000 }).forEach(() => {
      first.store.getState().advanceWorld(controls);
      [0, 0.2, 0.7, 1].forEach(alpha => first.history.sample(alpha));
      first.history.advance(first.store.getState().world!);
      second.store.getState().advanceWorld(controls);
    });
    expect(first.history.sample(1)).toEqual(second.history.sample(1));
    expect(first.store.getState().world).toEqual(second.store.getState().world);
  });

  it('preserves particles on pause and resets their positions and random stream on restart', () => {
    const { store, history } = setup();
    const initial = history.sample(1);
    store.getState().advanceWorld(controls);
    const firstRespawn = history.sample(1);
    history.reset(store.getState().world!);
    expect(history.sample(0)).toEqual(firstRespawn);
    store.getState().startGame('surveyor');
    expect(history.sample(0)).toEqual(initial);
    store.getState().advanceWorld(controls);
    expect(history.sample(1)).toEqual(firstRespawn);
    expect(Object.isFrozen(firstRespawn)).toBe(true);
    expect(Object.isFrozen(firstRespawn[0])).toBe(true);
  });

  it('starts a field restarted while moving already oriented to the player, with no first-tick rotation sweep', () => {
    // Jump arrival restarts the field mid-flight. The source assigns each star
    // the player rotation outright per moving frame; the restart must not paint
    // rotation 0 and then interpolate toward the heading.
    const store = createAppStore(module);
    store.getState().startGame('surveyor');
    const turning = { ...controls, turnRight: true };
    Array.from({ length: 6 }).forEach(() => store.getState().advanceWorld(turning));
    const moving = store.getState().world!;
    const player = moving.entities.find(entity => entity.id === moving.playerEntityId)!;
    if (player.kind !== 'player-ship') throw new Error('fixture player');
    expect(player.motion.speedPerFrame).not.toBe(0);
    expect(player.location.rotationDegrees).not.toBe(0);
    const definition = StarFieldDefinitionSchema.parse({
      ...demo.starField,
      stars: [{ ...demo.starField.stars[0], position: { x: 200, y: 200 } }],
    });
    const history = createStarFieldHistory(definition, module.definition.viewport, moving);
    expect(history.sample(0)[0]!.rotationDegrees).toBe(player.location.rotationDegrees);
    store.getState().advanceWorld(controls);
    const next = store.getState().world!;
    history.advance(next);
    // Straight flight after the restart: every sampled phase holds the heading.
    [0, 0.25, 0.5, 0.75, 1].forEach(alpha =>
      expect(history.sample(alpha)[0]!.rotationDegrees).toBeCloseTo(player.location.rotationDegrees, 9)
    );
    // A stationary start keeps the authored restart orientation.
    const still = createAppStore(module);
    still.getState().startGame('surveyor');
    expect(
      createStarFieldHistory(definition, module.definition.viewport, still.getState().world!).sample(0)[0]!
        .rotationDegrees
    ).toBe(0);
  });

  it('does not reseed or snap particle history for same-tick target selection', () => {
    const { store, history } = setup();
    store.getState().advanceWorld(controls);
    store.getState().advanceWorld(controls);
    const before = history.sample(0.5);
    store.getState().selectTarget('entity-3');
    expect(history.sample(0.5)).toEqual(before);
    store.getState().selectTarget(null);
    expect(history.sample(0.5)).toEqual(before);
  });

  it('keeps particles and parallax scroll for a same-tick command that rewrites entities', () => {
    // A purchase publishes new entities without running a tick. Restarting the
    // field there zeroed the scroll, snapping parallax layers (the system star)
    // back to their entry placement.
    const { store, history } = setup();
    Array.from({ length: 3 }).forEach(() => store.getState().advanceWorld(controls));
    const world = store.getState().world!;
    const particles = history.sample(0.5);
    const scroll = history.sampleOffset(1);
    expect(scroll).not.toEqual({ x: 0, y: 0 });
    history.advance({ ...world, entities: world.entities.map(entity => ({ ...entity })) });
    expect(history.sample(0.5)).toEqual(particles);
    expect(history.sampleOffset(1)).toEqual(scroll);
    // The next ordinary tick continues from the kept state rather than a restart.
    store.getState().advanceWorld(controls);
    expect(history.sampleOffset(0)).toEqual(scroll);
  });

  it('continues a replaced view of the same scene and restarts for a new game', () => {
    // A purchase remounts the renderer in the same system. The replacement
    // must keep the field and the scroll that places the parallax layers.
    const { store, history } = setup();
    Array.from({ length: 3 }).forEach(() => store.getState().advanceWorld(controls));
    const definition = StarFieldDefinitionSchema.parse({
      ...demo.starField,
      boundary: 'random-edge',
      stars: [{ ...demo.starField.stars[0], position: { x: 4, y: 479.99 } }],
    });
    const carried = history.snapshot();
    const world = store.getState().world!;
    const replacement = createStarFieldHistory(definition, module.definition.viewport, world, carried);
    expect(replacement.sample(0.5)).toEqual(history.sample(0.5));
    expect(replacement.sampleOffset(1)).toEqual(history.sampleOffset(1));
    expect(replacement.sampleOffset(1)).not.toEqual({ x: 0, y: 0 });
    // One tick later (the old view stopped first) still continues, with one step.
    store.getState().advanceWorld(controls);
    const later = createStarFieldHistory(definition, module.definition.viewport, store.getState().world!, carried);
    expect(later.sampleOffset(0)).toEqual(carried.scroll);
    // A new game in the same system starts at an earlier tick: fresh field.
    store.getState().startGame('surveyor');
    const fresh = createStarFieldHistory(definition, module.definition.viewport, store.getState().world!, carried);
    expect(fresh.sampleOffset(1)).toEqual({ x: 0, y: 0 });
    // A different field definition never adopts foreign particles.
    const other = StarFieldDefinitionSchema.parse({ ...definition, stars: [...definition.stars, ...definition.stars] });
    expect(createStarFieldHistory(other, module.definition.viewport, world, carried).sampleOffset(1)).toEqual({
      x: 0,
      y: 0,
    });
  });

  it('relays the live view first, then the last released snapshot, ignoring stale releases', () => {
    const handoff = createStarFieldHandoff();
    expect(handoff.take()).toBeNull();
    const { store, history } = setup();
    store.getState().advanceWorld(controls);
    const releaseOld = handoff.register(history.snapshot);
    expect(handoff.take()).toEqual(history.snapshot());
    // The replacement registers before the retiring view is destroyed.
    const replacement = createStarFieldHistory(
      StarFieldDefinitionSchema.parse({ ...demo.starField, stars: [demo.starField.stars[0]] }),
      module.definition.viewport,
      store.getState().world!
    );
    const releaseNew = handoff.register(replacement.snapshot);
    releaseOld();
    expect(handoff.take()).toEqual(replacement.snapshot());
    releaseNew();
    const kept = handoff.take();
    expect(kept).toEqual(replacement.snapshot());
    expect(Object.isFrozen(kept)).toBe(true);
  });

  it('supports independent toroidal wrapping without random draws', () => {
    const star = module.definition.starField!.stars[0]!;
    const sample = advanceStar(
      { x: 719, y: 10, rotationDegrees: 0, scaleY: 1, respawned: false },
      star,
      { x: 20, y: 0, speedPerFrame: -2, rotationDegrees: 90 },
      demo.viewport,
      'wrap',
      () => {
        throw new Error('Toroidal wrapping must not draw randomness');
      }
    );
    expect(sample).toMatchObject({ x: 2, y: 10, respawned: true });
  });

  it('rejects invalid particle definitions at the content boundary', () => {
    expect(StarFieldDefinitionSchema.safeParse({ ...demo.starField, seed: -1 }).success).toBe(false);
    expect(
      StarFieldDefinitionSchema.safeParse({
        ...demo.starField,
        stars: [{ ...demo.starField.stars[0], parallax: Infinity }],
      }).success
    ).toBe(false);
    expect(StarFieldDefinitionSchema.safeParse({ ...demo.starField, boundary: 'unknown' }).success).toBe(false);
  });
});
