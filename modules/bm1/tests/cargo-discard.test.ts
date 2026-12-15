import { describe, expect, it } from 'vitest';
import type { CargoPods } from '@engine/features/cargo/cargo-state';
import { cargoDiscardEffect } from '../features/trade/cargo-discard';
import { hudContent } from '../shell/hud/hud-content';
import { cargoHoldHint } from '../shell/hud/hud-read-model';

describe('source cargo dump policy', () => {
  it.each([
    [1, 0, 'tons'],
    [2, 0, 'payment'],
    [3, 1, 'destination'],
    [4, 2, 'goods'],
    [5, 3, 'tons'],
    [6, 3, 'payment'],
    [7, 4, 'destination'],
    [8, 5, 'goods'],
    [9, 6, 'tons'],
    [10, 6, 'payment'],
  ] as const)('row %i reads source slot %i %s', (row, slot, field) => {
    const test = (cargo: CargoPods) => cargoDiscardEffect({ cargo, slots: [row - 1] });
    expect(test([])).toBe(field === 'goods');
    expect(test([{ slot, goodsId: 'food', tons: 1 }])).toBe(field === 'tons' || field === 'goods');
    expect(test([{ slot, goodsId: 'food', tons: 1, contract: { destinationSystemId: 1, payout: 5 } }])).toBe(true);
    if (field === 'payment')
      expect(test([{ slot, goodsId: 'food', tons: 1, contract: { destinationSystemId: 1, payout: 0 } }])).toBe(false);
  });
  it('Dump All tests own tonnage and emits only a boolean effect', () => {
    const slots = Array.from({ length: 10 }, (_, slot) => slot);
    expect(cargoDiscardEffect({ cargo: [], slots })).toBe(false);
    expect(cargoDiscardEffect({ cargo: [{ slot: 9, goodsId: 'food', tons: 2 }], slots })).toBe(true);
  });
  it('binds all original dump and information controls', () => {
    const controls = hudContent.planes.flatMap(plane => plane.controls);
    Array.from({ length: 10 }, (_, slot) => slot).forEach(slot =>
      expect(controls.find(control => control.offset === 7822 + slot * 478)).toMatchObject({
        action: 'cargo-dump',
        cargoSlot: slot,
      })
    );
    expect(controls.find(control => control.offset === 26216)?.action).toBe('cargo-dump-all');
    expect(controls.find(control => control.offset === 24752)?.action).toBe('cargo-hint');
    expect(controls.filter(control => control.action === 'cargo-row-hint')).toHaveLength(10);
  });
  it.each([
    [100, 30, 0],
    [0, 0, 100],
    [100 - 100 / 3, 20, 33],
    [66.0001, 1, 33],
  ])('rounds source bar cover %s', (mask, remaining, percent) => {
    expect(cargoHoldHint(mask, remaining)).toBe(`Cargo hold ${percent}% full with ${remaining} tons remaining.`);
  });
});
