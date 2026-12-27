import { describe, expect, it, vi } from 'vitest';
import { createTransportInput, panelInputCode } from './transport-input';

describe('Original remaining shortcut sampling', () => {
  it.each([
    ['=', 'Equal', 187],
    ['+', 'Equal', 187],
    ['´', 'Equal', 187],
    ['`', 'Backquote', 192],
    ['~', 'Backquote', 192],
    ['ё', 'Backquote', 192],
    ['M', 'KeyM', 77],
    ['c', 'KeyC', 67],
    ['+', 'NumpadAdd', null],
  ] as const)('maps browser %s/%s to legacy code %s', (key, code, expected) => {
    expect(panelInputCode({ key, code })).toBe(expected);
  });
  it('samples closest-target every frame while menu keys retain the shared latch and source priority', () => {
    const order: string[] = [];
    const input = createTransportInput(
      () => {
        order.push('T');
        return true;
      },
      undefined,
      () => {
        order.push('F8');
        return true;
      },
      {
        map: () => order.push('M'),
        cargo: () => order.push('C'),
        toggle: () => order.push('toggle'),
        target: () => order.push('='),
      }
    );
    [192, 67, 119, 77, 84, 187].forEach(code => input.key(code));
    input.advance();
    input.advance();
    expect(order).toEqual(['=', 'T', '=']);
    input.key(84, false);
    Array.from({ length: 19 }).forEach(() => input.advance());
    expect(order.filter(value => value !== '=')).toEqual(['T', 'M']);
    input.key(77, false);
    Array.from({ length: 20 }).forEach(() => input.advance());
    expect(order.filter(value => value !== '=')).toEqual(['T', 'M', 'F8']);
    input.key(119, false);
    Array.from({ length: 100 }).forEach(() => input.advance());
    expect(order.filter(value => value !== '=')).toEqual(['T', 'M', 'F8', 'C']);
    input.key(67, false);
    Array.from({ length: 20 }).forEach(() => input.advance());
    expect(order.at(-1)).toBe('toggle');
    const size = order.length;
    input.releaseHeld();
    input.advance();
    expect(order).toHaveLength(size);
  });
  it('consumes twenty frames even when the map operation refuses', () => {
    const cargo = vi.fn();
    const map = vi.fn();
    const input = createTransportInput(() => true, undefined, undefined, {
      map,
      cargo,
      toggle: () => {},
      target: () => {},
    });
    input.key(77);
    input.advance();
    input.releaseHeld();
    input.key(67);
    Array.from({ length: 19 }).forEach(() => input.advance());
    expect(cargo).not.toHaveBeenCalled();
    input.advance();
    expect(cargo).toHaveBeenCalledOnce();
  });
  it('steps the target with held Control once per twenty frames under the shared latch', () => {
    const order: string[] = [];
    const shortcuts = {
      map: () => order.push('M'),
      cargo: () => order.push('C'),
      toggle: () => order.push('toggle'),
      target: () => order.push('='),
      cycle: () => order.push('Control'),
    };
    const input = createTransportInput(
      () => {
        order.push('T');
        return true;
      },
      undefined,
      undefined,
      shortcuts
    );
    input.key(17);
    Array.from({ length: 41 }).forEach(() => input.advance());
    expect(order).toEqual(['Control', 'Control', 'Control']);
    // The ship's own branches take the frame first; Control waits out their delay.
    order.length = 0;
    input.release();
    input.key(17);
    input.key(84);
    input.advance();
    expect(order).toEqual(['T']);
    input.key(84, false);
    Array.from({ length: 19 }).forEach(() => input.advance());
    expect(order).toEqual(['T']);
    input.advance();
    expect(order).toEqual(['T', 'Control']);
    // Control's own delay holds back the other menu keys.
    input.key(17, false);
    input.key(77);
    Array.from({ length: 19 }).forEach(() => input.advance());
    expect(order).toEqual(['T', 'Control']);
    input.advance();
    expect(order).toEqual(['T', 'Control', 'M']);
  });
  it('ignores Control without a cycling capability and after focus loss', () => {
    const map = vi.fn();
    const withoutCycle = createTransportInput(() => true, undefined, undefined, {
      map,
      cargo: vi.fn(),
      toggle: vi.fn(),
      target: vi.fn(),
    });
    withoutCycle.key(17);
    withoutCycle.key(77);
    withoutCycle.advance();
    expect(map).toHaveBeenCalledTimes(1);
    const cycle = vi.fn();
    const input = createTransportInput(() => true, undefined, undefined, {
      map: vi.fn(),
      cargo: vi.fn(),
      toggle: vi.fn(),
      target: vi.fn(),
      cycle,
    });
    input.key(17);
    input.releaseHeld();
    input.advance();
    expect(cycle).not.toHaveBeenCalled();
  });
});
