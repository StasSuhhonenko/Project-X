import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { selectGameHudView } from '@engine/ui/game-hud-view';
import pack from '../../public/game/module.json';
import { rules } from '../../rules';
import { SourceControl } from '../source-control';
import { HudArtwork } from './hud-artwork';
import { hudContent } from './hud-content';
import { createHudReadModel } from './hud-read-model';

vi.mock('react', async original => ({
  ...(await original<typeof import('react')>()),
  useRef: () => ({ current: null }),
}));

function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children as ReactNode)];
}
function setup(planeId: string) {
  const game = createGameModule(pack, rules);
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  const hud = selectGameHudView(store.getState())!;
  const model = createHudReadModel(hud, game.definition);
  const hint = vi.fn();
  const dump = vi.fn();
  const activate = vi.fn();
  const tree = HudArtwork({
    plane: hudContent.planes.find(plane => plane.id === planeId)!,
    drawnParentY: 282,
    model,
    hud,
    texts: {},
    controller: { hint, rollOut: vi.fn(), activate: vi.fn() },
    onActivate: activate,
    onDumpCargo: dump,
    cargoHints: ['Destination hint'],
  });
  const nodes = elements(tree);
  const control = (offset: number) =>
    nodes.find(
      node =>
        node.type === SourceControl && (node.props.control as { scriptOffset: number }).scriptOffset === offset + 88
    )!;
  const parent = (offset: number) => nodes.find(node => node.props.children === control(offset))!;
  return { hint, dump, activate, control, parent, model };
}

describe('original cargo control callbacks', () => {
  it('dispatches every row and Dump All without changing HUD navigation', () => {
    const h = setup('UI-11');
    Array.from({ length: 10 }, (_, slot) => slot).forEach(slot => {
      const control = h.control(7822 + 478 * slot);
      expect(control.props.disabled).toBe(false);
      (control.props.onActivate as () => void)();
      expect(h.dump).toHaveBeenLastCalledWith([slot]);
    });
    (h.control(26216).props.onActivate as () => void)();
    expect(h.dump).toHaveBeenLastCalledWith(Array.from({ length: 10 }, (_, slot) => slot));
    expect(h.activate).not.toHaveBeenCalled();
  });
  it('shows and clears the exact shared cargo-bar text', () => {
    const h = setup('UI-09');
    (h.parent(24752).props.onPointerEnter as () => void)();
    expect(h.hint).toHaveBeenLastCalledWith(h.model.cargo);
    (h.parent(24752).props.onPointerLeave as () => void)();
    expect(h.hint).toHaveBeenLastCalledWith('');
  });
  it('keeps per-row hover information active', () => {
    const h = setup('UI-11');
    (h.parent(28634).props.onPointerEnter as () => void)();
    expect(h.hint).toHaveBeenLastCalledWith('Destination hint');
    expect(h.control(28634).props.disabled).toBe(false);
  });
});
