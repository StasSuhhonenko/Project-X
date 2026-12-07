/** S13 repair interaction, deterministic replay and React command surface. */
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { advancePlayerRepair, quotePlayerRepair } from '@engine/simulation/features/repair';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import { RepairReadout } from '@engine/ui/repair-panel';
import { selectRepairView } from '@engine/ui/repair-selector';
import { rules } from '../rules';
import { withoutVisitTraffic } from './isolated-traffic';

const staged = JSON.parse(readFileSync('modules/bm1/public/game/module.json', 'utf8'));
const idle = Object.freeze({ accelerate: false, decelerate: false, turnLeft: false, turnRight: false });

function createDamagedGame(overrides: Record<string, unknown> = {}) {
  const data = structuredClone(staged);
  Object.assign(data.starts[0].player, { hull: 10, shields: 20, ...overrides });
  // S13 pins repair feedback without unrelated ambient enmity notices.
  const gameModule = createGameModule(data, withoutVisitTraffic(rules));
  const store = createAppStore(gameModule);
  store.getState().startGame('earth-officer');
  return { gameModule, store };
}

function renderPanel(gameModule: ReturnType<typeof createGameModule>, store: ReturnType<typeof createAppStore>) {
  const player = selectPlayerEntity(store.getState().world!);
  return renderToStaticMarkup(
    createElement(RepairReadout, {
      definition: gameModule.definition,
      playerDefinitionId: player.definitionId,
      repair: selectRepairView(store.getState(), gameModule)!,
      onBeginRepair: store.getState().beginRepair,
      onCancelRepair: store.getState().cancelRepair,
    })
  );
}

describe('S13 BM1 repair', () => {
  it('quotes the recovered price, debits once, progresses at five points and completes deterministically', () => {
    const first = createDamagedGame();
    const initial = first.store.getState().world!;
    const player = selectPlayerEntity(initial);
    const vessel = first.gameModule.catalog.getShipDefinition(player.definitionId)!;
    const system = first.gameModule.definition.systems.find(candidate => candidate.id === player.location.systemId)!;
    expect(quotePlayerRepair(initial, { vessel, system, rules })).toEqual({ resourceId: 'latinum', cost: 25 });
    expect(renderPanel(first.gameModule, first.store)).toContain('Begin repairs · 25 Latinum');

    first.store.getState().beginRepair();
    expect(selectPlayerEntity(first.store.getState().world!).inventory.resources.latinum).toBe(1475);
    expect(renderPanel(first.gameModule, first.store)).toContain('Cancel repairs');
    Array.from({ length: 6 }).forEach(() => first.store.getState().advanceWorld(idle));
    const completed = selectPlayerEntity(first.store.getState().world!);
    expect(completed.condition).toMatchObject({ hull: 30, shields: 50, repairing: false });
    expect(completed.inventory.resources.latinum).toBe(1475);
    expect(completed.feedback.notice).toMatchObject({ code: 'repairs-complete', message: 'Repairs complete...' });

    const second = createDamagedGame();
    second.store.getState().beginRepair();
    Array.from({ length: 6 }).forEach(() => second.store.getState().advanceWorld(idle));
    expect(second.store.getState().world).toEqual(first.store.getState().world);
  });

  it('locks steering and throttle while preserving existing drift, then permits unrefunded cancellation', () => {
    const { store } = createDamagedGame({ speedPerFrame: -2, rotationDegrees: 15 });
    store.getState().beginRepair();
    const before = selectPlayerEntity(store.getState().world!);
    store.getState().advanceWorld({ ...idle, accelerate: true, turnRight: true, firePrimary: true });
    const during = selectPlayerEntity(store.getState().world!);
    expect(during.motion.speedPerFrame).toBe(-2);
    expect(during.location.rotationDegrees).toBe(15);
    expect(during.location.position).not.toEqual(before.location.position);
    expect(during.armament.shotSequence).toBe(0);
    expect(during.inventory.resources.latinum).toBe(1475);

    store.getState().cancelRepair();
    expect(selectPlayerEntity(store.getState().world!).condition.repairing).toBe(false);
    expect(selectPlayerEntity(store.getState().world!).inventory.resources.latinum).toBe(1475);
    store.getState().advanceWorld({ ...idle, accelerate: true });
    expect(selectPlayerEntity(store.getState().world!).motion.speedPerFrame).toBeLessThan(-2);
  });

  it.each([
    ['full hull', { hull: 30, shields: 0 }],
    ['insufficient latinum', { resources: { latinum: 1, deuranium: 0, antimatter: 5 } }],
    ['outside planet interaction view', { position: { x: 10_000, y: 10_000 } }],
  ])('rejects %s without publishing or mutating state', (_label, overrides) => {
    const { store } = createDamagedGame(overrides);
    const before = store.getState().world!;
    const publication = vi.fn();
    const unsubscribe = store.subscribe(publication);
    store.getState().beginRepair();
    unsubscribe();
    expect(store.getState().world).toBe(before);
    expect(publication).not.toHaveBeenCalled();
  });

  it('rejects an unpopulated planet and invalid module healing atomically', () => {
    const unpopulated = structuredClone(staged);
    unpopulated.starts[0].player.hull = 10;
    unpopulated.systems[0].initialPopulationBillions = 0;
    const gameModule = createGameModule(unpopulated, rules);
    const store = createAppStore(gameModule);
    store.getState().startGame('earth-officer');
    const before = store.getState().world!;
    store.getState().beginRepair();
    expect(store.getState().world).toBe(before);

    const invalid = createDamagedGame();
    invalid.store.getState().beginRepair();
    const paid = invalid.store.getState().world!;
    const brokenModule = createGameModule(structuredClone(staged), {
      ...rules,
      updateRepair: context => ({ ...context.player, hull: context.vessel.maximumHull + 1 }),
    });
    expect(() =>
      advancePlayerRepair(
        paid,
        invalid.gameModule.catalog.getShipDefinition(selectPlayerEntity(paid).definitionId)!,
        brokenModule.rules
      )
    ).toThrow('cannot exceed vessel durability limits');
    expect(invalid.store.getState().world).toBe(paid);
  });
});
