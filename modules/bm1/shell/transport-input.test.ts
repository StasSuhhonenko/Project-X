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
});
