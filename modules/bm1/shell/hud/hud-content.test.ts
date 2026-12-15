import { describe, expect, it } from 'vitest';
import { hudContent, HudContentSchema } from './hud-content';
import raw from './hud-data.json';
import { layoutHudText } from './hud-glyphs';

describe('maintained HUD input boundary and original glyphs', () => {
  it.each(['cargo-dump', 'cargo-row-hint'])('requires the authored slot on %s controls', action => {
    const missing = structuredClone(raw);
    const row = missing.planes.flatMap(plane => plane.controls).find(control => control.action === action)!;
    Reflect.deleteProperty(row, 'cargoSlot');
    expect(() => HudContentSchema.parse(missing)).toThrow();
    const wrongSlot = structuredClone(raw);
    const mismatched = wrongSlot.planes.flatMap(plane => plane.controls).find(control => control.action === action)!;
    Object.assign(mismatched, { cargoSlot: 1 });
    expect(() => HudContentSchema.parse(wrongSlot)).toThrow(/authored control offset/);
    const wrongOffset = structuredClone(raw);
    wrongOffset.planes.flatMap(plane => plane.controls).find(control => control.action === action)!.offset += 1;
    expect(() => HudContentSchema.parse(wrongOffset)).toThrow(/authored control offset/);
  });
  it('rejects duplicate owners, malformed paths and invalid Hit extents', () => {
    const duplicate = structuredClone(raw);
    duplicate.planes[1]!.id = duplicate.planes[0]!.id;
    expect(() => HudContentSchema.parse(duplicate)).toThrow(/distinct owners/);
    const badPath = structuredClone(raw);
    badPath.font.glyphs[0]!.path = '<script/>';
    expect(() => HudContentSchema.parse(badPath)).toThrow();
    const badHit = structuredClone(raw);
    badHit.planes[0]!.controls[0]!.right = -1000;
    expect(() => HudContentSchema.parse(badHit)).toThrow(/Hit extent/);
    const wrongAsset = structuredClone(raw);
    wrongAsset.planes[0]!.asset = 'hud-UI-11.svg';
    expect(() => HudContentSchema.parse(wrongAsset)).toThrow(/source plane owner/);
    const wrongCommand = structuredClone(raw);
    wrongCommand.planes[0]!.controls.find(control => control.action === 'cargo')!.action = 'map';
    expect(() => HudContentSchema.parse(wrongCommand)).toThrow(/exact source action binding/);
    const duplicateReceiver = structuredClone(raw);
    duplicateReceiver.planes[0]!.fields[1]!.variable = duplicateReceiver.planes[0]!.fields[0]!.variable;
    expect(() => HudContentSchema.parse(duplicateReceiver)).toThrow(/field receivers/);
  });
  it('preserves embedded advances/wrapping and refuses unsupported runtime text', () => {
    const field = hudContent.planes[0]!.fields.find(field => field.variable === 'playerresources')!;
    const exact = layoutHudText(field, '12');
    expect(exact[1]!.x).toBe(
      Math.trunc(((hudContent.font.glyphs.find(g => g.code === 49)!.advance * field.size) / hudContent.font.em) * 20) /
        20
    );
    const wrapped = layoutHudText({ ...field, width: 12 }, '12 34');
    expect(wrapped.at(-1)!.y).toBeGreaterThan(wrapped[0]!.y);
    expect(layoutHudText(field, '')).toEqual([]);
    expect(() => layoutHudText(field, '🚀')).toThrow(/HUD glyph unavailable/);
    expect(Object.isFrozen(hudContent.font.glyphs[0])).toBe(true);
  });
});
