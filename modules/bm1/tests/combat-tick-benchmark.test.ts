import { performance } from 'node:perf_hooks';
import { afterAll, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { IDLE_PLAYER_CONTROLS } from '@engine/simulation/commands/player-controls';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import { countWorldParses } from '../../../tests/fixtures/golden-replay';
import definition from '../public/game/module.json';
import { rules } from '../rules';
import { withCombatPilot } from './combat-pilot';

const enabled = process.env.RUN_COMBAT_TICK_BENCHMARK === '1';
// Measure production semantics: no development assertions or freezing. The flag
// is read when modules load, so the stub must run before the imports above.
vi.hoisted(() => {
  if (process.env.RUN_COMBAT_TICK_BENCHMARK === '1') vi.stubEnv('DEV', false);
});
afterAll(() => vi.unstubAllEnvs());

const ticksPerBout = 1_000;
const bouts = 5;
const controls = { ...IDLE_PLAYER_CONTROLS, firePrimary: true };

it.runIf(enabled)('measures 5,000 BM1 combat ticks', { timeout: 60_000 }, () => {
  // The reinforced test hull keeps the combat simulation running through return fire.
  const game = createGameModule(withCombatPilot(definition), rules);
  const createBouts = () =>
    Array.from({ length: bouts }, () => {
      const store = createAppStore(game, { sessionSeed: () => 165 });
      store.getState().startGame('c2c-vulcan-acceptance');
      const world = store.getState().world!;
      const target = world.entities.find(
        entity => entity.kind === 'station' && entity.stationId === 'vulcan-university'
      );
      expect(target).toBeDefined();
      store.getState().selectTarget(target!.id);
      return { store, initialTick: world.tick };
    });

  const advanceBouts = (sessions: ReturnType<typeof createBouts>) => {
    sessions.forEach(({ store }) => {
      // Run each tick in order. Cooldown, energy and NPC decisions carry into the next tick.
      for (let tick = 0; tick < ticksPerBout; tick++) store.getState().advanceWorld(controls);
    });
  };
  const verifyBouts = (sessions: ReturnType<typeof createBouts>) => {
    sessions.forEach(({ store, initialTick }) => {
      const world = store.getState().world!;
      expect(world.tick).toBe(initialTick + ticksPerBout);
      expect(selectPlayerEntity(world).armament.resolvedShotSequence).toBeGreaterThan(0);
    });
  };

  const timed = createBouts();
  const start = performance.now();
  advanceBouts(timed);
  const elapsed = performance.now() - start;
  verifyBouts(timed);

  // Count parses in a fresh run so spy overhead stays out of the wall time.
  const counted = createBouts();
  const parses = countWorldParses(() => advanceBouts(counted));
  verifyBouts(counted);
  console.log(`BM1 combat benchmark (${ticksPerBout * bouts} ticks): ${elapsed.toFixed(1)} ms, ${parses} world parses`);
});
