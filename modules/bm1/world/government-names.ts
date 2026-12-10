/** Government display names as the original holds them: one name table that
 * every system label reads. */
import type { GameModuleDefinition } from '@engine/content/schemas/game-module';
import { devFreeze } from '@engine/simulation/dev-checks';
import type { PlayerIdentity } from '@engine/simulation/model/player-identity';
import { unownedWorldContent } from './unowned-world-content';

/** The player's own government in the original government numbering. */
export const PLAYER_GOVERNMENT_ID = 16;

type GovernmentNames = GameModuleDefinition['governments'];

/**
 * The original overwrites entry 16 of its name table with the government name
 * typed at the start (`_root.govtArray[16] = mygovtname`), so every label for a
 * player-owned system shows that name, even an empty one. Content keeps a
 * placeholder name for that entry; it remains only while no identity exists.
 * The same definition is returned when nothing changes, so memoised readers
 * keep their inputs stable.
 */
export function withPlayerGovernmentName<Definition extends Pick<GameModuleDefinition, 'governments'>>(
  definition: Definition,
  identity: Pick<PlayerIdentity, 'governmentName'> | null
): Definition {
  if (!identity) return definition;
  const declared = definition.governments.find(row => row.id === PLAYER_GOVERNMENT_ID);
  if (!declared || declared.name === identity.governmentName) return definition;
  return devFreeze({
    ...definition,
    governments: devFreeze(
      definition.governments.map(row =>
        row.id === PLAYER_GOVERNMENT_ID ? devFreeze({ ...row, name: identity.governmentName }) : row
      )
    ),
  });
}

/** One label rule for planets, scans and the map: unowned systems use the
 * original "None"; an unknown id yields undefined so callers can fail loudly. */
export function governmentLabel(governments: GovernmentNames, governmentId: number | null): string | undefined {
  if (governmentId === null) return unownedWorldContent.governmentLabel;
  return governments.find(row => row.id === governmentId)?.name;
}
