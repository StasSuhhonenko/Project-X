/** C2c consumes real condition and standing without reconstructing game rules. */
import { describe, expect, it } from 'vitest';
import { GameModuleSchema } from '@engine/content/schemas/game-module';
import { SelectedContactViewSchema } from '@engine/ui/contact-view';
import { SelectedTargetViewSchema } from '@engine/ui/selected-target-view';
import { SystemStandingViewSchema } from '@engine/ui/system-standing-view';
import { createContactReadModel } from '../features/contact/ui/contact-read-model';
import { lifecycleMetadata } from '../features/population/lifecycle-content';
import moduleData from '../public/game/module.json';
import { hudContent } from '../shell/hud/hud-content';
import { layoutHudText } from '../shell/hud/hud-glyphs';
import { localPrestigeText } from '../shell/hud/standing-read-model';
import { createTacticalReadModel } from '../shell/tactical/tactical-read-model';

const definition = GameModuleSchema.parse(moduleData);
const station = {
  kind: 'station',
  id: 'entity-3',
  stationId: 'vulcan-university',
  definitionId: 72,
  systemId: 12,
  relativeX: 0,
  relativeY: 10,
};

describe('C2c original receivers', () => {
  it('uses scalar station strength and strict source disabled threshold', () => {
    const target = SelectedTargetViewSchema.parse({ ...station, combat: { strength: 397, maximumStrength: 400 } });
    expect(createTacticalReadModel(target, definition)!.coverPercent).toBeCloseTo(0.75);
    expect(
      createTacticalReadModel(
        SelectedTargetViewSchema.parse({ ...station, combat: { strength: 20, maximumStrength: 400 } }),
        definition
      )!.disabled
    ).toBe(false);
    expect(
      createTacticalReadModel(
        SelectedTargetViewSchema.parse({ ...station, combat: { strength: 19, maximumStrength: 400 } }),
        definition
      )!.disabled
    ).toBe(true);
    expect(target.kind === 'station' && Object.isFrozen(target.combat)).toBe(true);
    expect(
      SelectedTargetViewSchema.safeParse({ ...station, combat: { strength: 401, maximumStrength: 400 } }).success
    ).toBe(false);
    expect(createTacticalReadModel(null, definition)).toBeNull();
  });

  it('writes signed floored prestige into the recovered receiver and rejects nonfinite facts', () => {
    const field = hudContent.planes.flatMap(plane => plane.fields).find(field => field.variable === 'localprestige')!;
    [100, 0, -50, -50.1].forEach(value => {
      const standing = SystemStandingViewSchema.parse({ systemId: 12, value });
      const text = localPrestigeText(standing);
      expect(text).toBe(`Local Prestige: ${Math.floor(value)}%`);
      expect(() => layoutHudText(field, text)).not.toThrow();
      expect(Object.isFrozen(standing)).toBe(true);
    });
    expect(localPrestigeText(null)).toBe('');
    expect(SystemStandingViewSchema.safeParse({ systemId: 12, value: Infinity }).success).toBe(false);
  });

  it('writes actual generated names into the original shipname contact receiver', () => {
    const contact = SelectedContactViewSchema.parse({
      kind: 'npc-ship',
      id: 'entity-9',
      definitionId: 25,
      systemId: 12,
      relativeX: 0,
      relativeY: 0,
      displayName: 'VSS Test',
    });
    expect(createContactReadModel(contact, definition).texts).toMatchObject({ shipname: 'VSS Test' });
    if (contact.kind !== 'npc-ship') throw new Error('Expected ship contact');
    lifecycleMetadata.names.forEach(displayName => {
      expect(() => createContactReadModel({ ...contact, displayName }, definition)).not.toThrow();
    });
  });
});
