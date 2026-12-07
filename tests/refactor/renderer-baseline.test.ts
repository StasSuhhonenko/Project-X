/** Special-effect geometry frozen before the renderer refactor moved its owners.
 * The fixture was captured once; compare against those bytes and never
 * regenerate them. The fixture's gameplay traces are deliberately unused: they
 * described a world shape that later features have since outgrown, and
 * deterministic continuation is covered by the save/restore replay tests. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import bm1 from '../../modules/bm1/public/game/module.json';
import { rules as bm1Rules } from '../../modules/bm1/rules';
import { createGameModule } from '../../src/content/game-module';
import { specialEffectAppearance, specialEffectBounds } from '../../src/simulation/geometry/effect-geometry';
import { SpecialEffectStateSchema } from '../../src/simulation/model/special-effect-state';
import { hasLocalEvidence } from '../fixtures/local-evidence';

// The captured fixture is local-only recovery evidence and is not published.
const BASELINE = 'analysis/renderer-refactor-2026-11-05/baseline.json';

it.skipIf(!hasLocalEvidence(BASELINE))('preserves pre-refactor nested special-effect geometry', () => {
  const game = createGameModule(bm1, bm1Rules);
  const geometry = game.definition.combatGeometry.specialEffects.flatMap(visual => {
    const weapon = game.definition.content.weaponDefinitions.find(item => {
      const special = bm1Rules.getSpecialWeapon?.(item.id);
      return special && 'effectDefinitionId' in special && special.effectDefinitionId === visual.id;
    });
    const special = weapon && bm1Rules.getSpecialWeapon?.(weapon.id);
    if (!special || special.kind !== 'pulse') return [];
    return [0, 1, 2, 37, 76, 301, 400].flatMap(ageTicks =>
      [1, 100, 150.5].map(scalePercent => {
        const effect = SpecialEffectStateSchema.parse({
          kind: 'pulse',
          id: 'entity-100',
          emitterEntityId: 'entity-1',
          emitterDefinitionId: 25,
          weaponDefinitionId: weapon!.id,
          systemId: 1,
          origin: { x: 13.25, y: -7.5 },
          spawnedTick: 0,
          ageTicks,
          effectDefinitionId: visual.id,
          policy: special.policy,
          cursor: null,
          scalePercent,
          alphaPercent: 100,
        });
        return {
          id: visual.id,
          ageTicks,
          scalePercent,
          appearance: specialEffectAppearance(effect, visual),
          bounds: specialEffectBounds(effect, visual),
        };
      })
    );
  });
  const baseline = JSON.parse(readFileSync(BASELINE, 'utf8'));
  // An empty projection would match an empty fixture section and prove nothing.
  expect(geometry.length).toBeGreaterThan(0);
  expect(geometry).toEqual(baseline.geometry);
});
