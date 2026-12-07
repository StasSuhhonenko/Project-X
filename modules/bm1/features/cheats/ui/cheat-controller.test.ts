import { describe, expect, it, vi } from 'vitest';
import { createTransportInput } from '../../../shell/transport-input';
import { createCheatController } from './cheat-controller';

describe('C17a transient console and source latch', () => {
  it('grows in five source frames, resets on replacement and publishes immutable snapshots', () => {
    const controller = createCheatController();
    controller.advance();
    expect(controller.getSnapshot().scale).toBe(0);
    controller.open();
    [20, 40, 60, 80, 100, 100].forEach(scale => {
      controller.advance();
      expect(controller.getSnapshot().scale).toBe(scale);
    });
    controller.setText('anything\n');
    expect(Object.isFrozen(controller.getSnapshot())).toBe(true);
    controller.open();
    expect(controller.getSnapshot()).toMatchObject({ open: true, scale: 0, text: '', revision: 2 });
  });
  it.each(['maxlat', '', 'unknown', 'urmine', 'maxlat\n'])(
    'submits exact text %j then closes even on refusal',
    text => {
      const controller = createCheatController();
      const submit = vi.fn(() => false);
      controller.open();
      controller.setText(text);
      controller.submit(submit);
      expect(submit).toHaveBeenCalledExactlyOnceWith({ text });
      expect(controller.getSnapshot()).toMatchObject({ open: false, scale: 0, text: '' });
      controller.submit(submit);
      expect(submit).toHaveBeenCalledTimes(1);
    }
  );
  it('closes even if a host callback throws and rejects malformed named actions', () => {
    const controller = createCheatController();
    controller.open();
    expect(() => controller.setText(5 as unknown as string)).toThrow();
    expect(() =>
      controller.submit(() => {
        throw Error('host');
      })
    ).toThrow('host');
    expect(controller.getSnapshot().open).toBe(false);
  });
  it('T precedes F8, F8 precedes digits, and F8 holds the shared100-frame delay', () => {
    const transport = vi.fn(() => true),
      fleet = vi.fn(() => true),
      open = vi.fn(() => true);
    const latch = createTransportInput(transport, fleet, open);
    [49, 119, 84].forEach(code => latch.key(code));
    latch.advance();
    expect(transport).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
    latch.key(84, false);
    Array.from({ length: 19 }).forEach(() => latch.advance());
    expect(open).not.toHaveBeenCalled();
    latch.advance();
    expect(open).toHaveBeenCalledTimes(1);
    expect(fleet).not.toHaveBeenCalled();
    Array.from({ length: 99 }).forEach(() => latch.advance());
    expect(open).toHaveBeenCalledTimes(1);
    latch.advance();
    expect(open).toHaveBeenCalledTimes(2);
  });
  it('focus release retains countdown; absent capability acquires no delay', () => {
    const open = vi.fn(() => true),
      fleet = vi.fn(() => true);
    const latch = createTransportInput(() => true, fleet, open);
    latch.key(119);
    latch.advance();
    latch.releaseHeld();
    latch.key(49);
    Array.from({ length: 99 }).forEach(() => latch.advance());
    expect(fleet).not.toHaveBeenCalled();
    latch.advance();
    expect(fleet).toHaveBeenCalledTimes(1);
    fleet.mockClear();
    const absent = createTransportInput(() => true, fleet);
    absent.key(119);
    absent.advance();
    absent.key(49);
    absent.advance();
    expect(fleet).toHaveBeenCalledTimes(1);
  });
});
