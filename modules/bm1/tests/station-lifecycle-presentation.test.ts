import { describe, expect, it } from 'vitest';
import { GameModuleSchema } from '@engine/content/schemas/game-module';
import type { SelectedContactView } from '@engine/ui/contact-view';
import type { SelectedTargetView } from '@engine/ui/selected-target-view';
import type { SystemStandingView } from '@engine/ui/system-standing-view';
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
} as const;

describe('Station condition and standing receivers', () => {
  it('uses scalar station strength and strict source disabled threshold', () => {
    const target = { ...station, combat: { strength: 397, maximumStrength: 400 } } satisfies SelectedTargetView;
    expect(createTacticalReadModel(target, definition)!.coverPercent).toBeCloseTo(0.75);
    expect(
      createTacticalReadModel(
        { ...station, combat: { strength: 20, maximumStrength: 400 } } satisfies SelectedTargetView,
        definition
      )!.disabled
    ).toBe(false);
    expect(
      createTacticalReadModel(
        { ...station, combat: { strength: 19, maximumStrength: 400 } } satisfies SelectedTargetView,
        definition
      )!.disabled
    ).toBe(true);
    expect(createTacticalReadModel(null, definition)).toBeNull();
  });

  it('writes signed floored prestige into the recovered receiver', () => {
    const field = hudContent.planes.flatMap(plane => plane.fields).find(field => field.variable === 'localprestige')!;
    [100, 0, -50, -50.1].forEach(value => {
      const standing = { systemId: 12, value } satisfies SystemStandingView;
      const text = localPrestigeText(standing);
      expect(text).toBe(`Local Prestige: ${Math.floor(value)}%`);
      expect(() => layoutHudText(field, text)).not.toThrow();
    });
    expect(localPrestigeText(null)).toBe('');
  });

  it('writes actual generated names into the original shipname contact receiver', () => {
    const contact = {
      kind: 'npc-ship',
      id: 'entity-9',
      definitionId: 25,
      systemId: 12,
      relativeX: 0,
      relativeY: 0,
      raceId: null,
      displayName: 'VSS Test',
      alert: 'peaceful',
      targetsPlayer: false,
    } satisfies SelectedContactView;
    expect(createContactReadModel(contact, definition).texts).toMatchObject({ shipname: 'VSS Test' });
    if (contact.kind !== 'npc-ship') throw new Error('Expected ship contact');
    lifecycleMetadata.names.forEach(displayName => {
      expect(() => createContactReadModel({ ...contact, displayName }, definition)).not.toThrow();
    });
  });
});
