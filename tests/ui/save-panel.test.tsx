/** Persistent save operations must outlive changes to their rendered location. */
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createVesselPurchaseLifecycle } from '../../src/app/vessel-purchase-lifecycle';
import { createGameModule } from '../../src/content/game-module';
// This harness evaluates the hook with mocked React primitives and an explicit
// cell cursor; it is not a component render or a second production hook.
import { useSavePanel as evaluateSavePanelHarness } from '../../src/ui/save-panel';
import { selectVesselOffers } from '../../src/ui/vessel-purchase-view';
import { createGovernmentFixture, surveyGovernments } from '../fixtures/governments-module';

const harness = vi.hoisted(() => ({
  cursor: 0,
  cells: [] as unknown[],
  load: vi.fn(),
  save: vi.fn(),
}));

vi.mock('react', async importOriginal => ({
  ...(await importOriginal<typeof import('react')>()),
  useMemo: (factory: () => unknown) => factory(),
  useRef: (initial: unknown) => {
    const index = harness.cursor++;
    harness.cells[index] ??= { current: initial };
    return harness.cells[index];
  },
  useState: (initial: unknown) => {
    const index = harness.cursor++;
    if (!(index in harness.cells)) harness.cells[index] = initial;
    return [
      harness.cells[index],
      (next: unknown) => {
        harness.cells[index] = next;
      },
    ];
  },
}));

vi.mock('../../src/platform/browser/indexeddb-save-slot', () => ({
  createIndexedDbSaveSlot: () => ({}),
  loadCurrentGame: harness.load,
  saveCurrentGame: harness.save,
}));

type ControlProps = { readonly children?: ReactNode; readonly onClick?: () => void; readonly disabled?: boolean };

/** Traverse native React controls without introducing a browser/test renderer. */
function button(node: ReactNode, label: string): ReactElement<ControlProps> | undefined {
  return Children.toArray(node)
    .flatMap(child => {
      if (!isValidElement<ControlProps>(child)) return [];
      if (child.type === 'button' && child.props.children === label) return [child];
      const nested = button(child.props.children, label);
      return nested ? [nested] : [];
    })
    .at(0);
}

beforeEach(() => {
  harness.cursor = 0;
  harness.cells = [];
  harness.load.mockReset();
  harness.save.mockReset();
});

describe('application-owned browser save controls', () => {
  it.each([
    ['Save in browser', 'purchase'],
    ['Export file', 'purchase'],
    ['Save in browser', 'Transport'],
    ['Export file', 'Transport'],
  ])('refuses %s during unresolved %s artwork preflight', async (label, operation) => {
    const base = createGovernmentFixture({
      ...surveyGovernments,
      colonise: facts => ({ outcome: 'claimed', randomState: facts.randomState, notice: 'Settled.', effects: [] }),
      victory: facts => ({
        kind: 'award',
        governmentId: 71,
        notice: 'Awarded.',
        refit: {
          vesselDefinitionId: 3,
          energy: 7,
          motion: facts.player.motion,
          rotationDegrees: 0,
          resetCloak: true,
          refill: null,
        },
      }),
    });
    const gameModule =
      operation === 'purchase'
        ? createGameModule(demo, rules)
        : createGameModule(base.definition, {
            ...base.rules,
            missions: undefined,
            boarding: undefined,
            transport: { canReachSurface: () => true },
          });
    const store = createAppStore(gameModule);
    store.getState().startGame('surveyor');
    let resolve!: () => void;
    const lifecycle = createVesselPurchaseLifecycle(
      store,
      gameModule,
      vi.fn(),
      () =>
        new Promise<void>(ready => {
          resolve = ready;
        })
    );
    const render = () => {
      harness.cursor = 0;
      return evaluateSavePanelHarness({ store, gameModule, canSave: true, isSaveBlocked: lifecycle.isBusy });
    };
    // A control rendered before preflight must check the live lock when clicked.
    const tools = render();
    const source = store.getState().world;
    if (operation === 'purchase')
      lifecycle.purchase(
        selectVesselOffers(store.getState(), gameModule).find(offer => offer.intent.vesselDefinitionId === 3)!.intent
      );
    if (operation === 'Transport') expect(lifecycle.transport()).toBe(true);
    expect(lifecycle.isBusy()).toBe(true);
    expect(lifecycle.pausesWorld()).toBe(false);
    button(tools, label)!.props.onClick!();
    await Promise.resolve();
    expect(harness.save).not.toHaveBeenCalled();
    expect(renderToStaticMarkup(render())).toContain('Wait for travel or vessel preparation');
    expect(store.getState().world).toBe(source);
    resolve();
    await Promise.resolve();
    await Promise.resolve();
    lifecycle.onViewReady(3);
    harness.save.mockResolvedValueOnce(undefined);
    button(render(), 'Save in browser')!.props.onClick!();
    await Promise.resolve();
    expect(harness.save).toHaveBeenCalledOnce();
    lifecycle.dispose();
  });
  it('retains the in-flight lock and completion feedback when controls move into gameplay', async () => {
    const gameModule = createGameModule(demo, rules);
    const store = createAppStore(gameModule);
    let complete!: (loaded: boolean) => void;
    harness.load.mockImplementation(
      () =>
        new Promise<boolean>(resolve => {
          complete = resolve;
        })
    );
    const render = (canSave: boolean) => {
      harness.cursor = 0;
      return evaluateSavePanelHarness({ store, gameModule, canSave });
    };

    const entryTools = render(false);
    button(entryTools, 'Load browser save')!.props.onClick!();
    expect(harness.load).toHaveBeenCalledOnce();
    store.getState().startGame('surveyor');
    const gameTools = render(true);
    expect(button(gameTools, 'Save in browser')!.props.disabled).toBe(true);
    button(gameTools, 'Save in browser')!.props.onClick!();
    expect(harness.save).not.toHaveBeenCalled();

    complete(true);
    await Promise.resolve();
    await Promise.resolve();
    const completedTools = render(true);
    expect(button(completedTools, 'Save in browser')!.props.disabled).toBe(false);
    expect(renderToStaticMarkup(completedTools)).toContain('Loaded browser save.');
  });

  it('retains a failed operation across menu and terminal placement, then unlocks recovery', async () => {
    const gameModule = createGameModule(demo, rules);
    const store = createAppStore(gameModule);
    let fail!: (error: Error) => void;
    harness.load.mockImplementationOnce(
      () =>
        new Promise<boolean>((_resolve, reject) => {
          fail = reject;
        })
    );
    const render = (canSave: boolean) => {
      harness.cursor = 0;
      return evaluateSavePanelHarness({ store, gameModule, canSave });
    };

    const activeTools = render(true);
    button(activeTools, 'Load browser save')!.props.onClick!();
    // Both menu and destroyed-world placement hide save/export. Moving the
    // controls must retain the lock even when their available actions change.
    const recoveryTools = render(false);
    expect(button(recoveryTools, 'Save in browser')).toBeUndefined();
    expect(button(recoveryTools, 'Export file')).toBeUndefined();
    expect(button(recoveryTools, 'Import file')!.props.disabled).toBe(true);
    button(recoveryTools, 'Load browser save')!.props.onClick!();
    expect(harness.load).toHaveBeenCalledOnce();

    fail(new Error('Storage read failed.'));
    await Promise.resolve();
    await Promise.resolve();
    const failedTools = render(false);
    expect(renderToStaticMarkup(failedTools)).toContain('role="alert">Storage read failed.');
    expect(button(failedTools, 'Load browser save')!.props.disabled).toBe(false);

    harness.load.mockResolvedValueOnce(false);
    button(failedTools, 'Load browser save')!.props.onClick!();
    await Promise.resolve();
    await Promise.resolve();
    expect(harness.load).toHaveBeenCalledTimes(2);
    const emptyTools = render(false);
    expect(renderToStaticMarkup(emptyTools)).toContain('No browser save found for this game.');
    expect(renderToStaticMarkup(emptyTools)).not.toContain('Storage read failed.');
    expect(button(emptyTools, 'Import file')!.props.disabled).toBe(false);
  });
});
