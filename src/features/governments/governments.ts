import type { GameModule } from '../../content/game-module';
import type { SystemDefinition } from '../../content/schemas/game-module';
import { devFreeze } from '../../simulation/dev-checks';
import { freezeWorld } from '../../simulation/model/world-schema';
import type { WorldState } from '../../simulation/model/world-state';
import { GovernmentsStateSchema, type GovernmentAssignment } from './governments-state';

type GovernmentWorld = Pick<WorldState, 'governments'>;
type GovernmentSystem = Pick<SystemDefinition, 'id' | 'governmentId' | 'opposingGovernmentId'>;
type Environment = {
  readonly rules: Pick<GameModule['rules'], 'governments'>;
  readonly definition: Pick<GameModule['definition'], 'systems' | 'governments'>;
};

export function selectSystemGovernments(world: GovernmentWorld, system: GovernmentSystem) {
  const record = world.governments?.find(row => row.systemId === system.id);
  return devFreeze({
    governmentId: record?.governmentId === undefined ? system.governmentId : record.governmentId,
    opposingGovernmentId:
      record?.opposingGovernmentId === undefined ? system.opposingGovernmentId : record.opposingGovernmentId,
  });
}

/** Observations stay stale until a module explicitly writes them again. */
export function selectSystemClassification(world: GovernmentWorld, systemId: number): number | null {
  return world.governments?.find(row => row.systemId === systemId)?.classificationId ?? null;
}

export interface GovernmentCensusEntry {
  readonly systemId: number;
  readonly governmentId: number | null;
  readonly opposingGovernmentId: number | null;
  readonly classificationId: number | null;
  readonly standing: number | null;
}

/** Every declared government slot participates, including slots without spatial rights. */
export function selectGovernmentCensus(
  world: GovernmentWorld & Pick<WorldState, 'lifecycle'>,
  game: {
    readonly rules: Pick<GameModule['rules'], 'governments'>;
    readonly definition: Pick<GameModule['definition'], 'systems'>;
  }
): readonly GovernmentCensusEntry[] {
  return devFreeze(
    [...game.definition.systems, ...(game.rules.governments?.additionalSystems ?? [])]
      .sort((a, b) => a.id - b.id)
      .map(system =>
        devFreeze({
          systemId: system.id,
          ...selectSystemGovernments(world, system),
          classificationId: selectSystemClassification(world, system.id),
          standing: world.lifecycle.systemStanding.find(row => row.systemId === system.id)?.value ?? null,
        })
      )
  );
}

/** Shape validation alone cannot authenticate module identities. */
export function validateGovernmentAssignments(input: unknown, game: Environment) {
  const records = GovernmentsStateSchema.parse(input);
  const policy = game.rules.governments;
  if (!policy) throw Error('Government assignments require the capability.');
  records.forEach(record => {
    if (
      !game.definition.systems.some(system => system.id === record.systemId) &&
      !policy.additionalSystems?.some(system => system.id === record.systemId)
    )
      throw Error('Government assignment references an unknown system.');
    [record.governmentId, record.opposingGovernmentId].forEach(id => {
      if (id !== undefined && id !== null && !game.definition.governments.some(government => government.id === id))
        throw Error('Government assignment references an unknown government.');
    });
    if (record.classificationId !== undefined && !policy.classificationIds.includes(record.classificationId))
      throw Error('Government assignment references an unknown classification.');
  });
  return records;
}

/** Restore accepts only what the assignment operation can produce: one record per
 * system, no field equal to the declared default, and no empty record. */
export function validateGovernmentsState(input: unknown, game: Environment) {
  const records = validateGovernmentAssignments(input, game);
  records.forEach(record => {
    const system =
      game.definition.systems.find(row => row.id === record.systemId) ??
      game.rules.governments?.additionalSystems?.find(row => row.id === record.systemId)!;
    if (record.governmentId === system.governmentId || record.opposingGovernmentId === system.opposingGovernmentId)
      throw Error('Saved government records must not repeat declared defaults.');
    if (Object.keys(record).length === 1) throw Error('Saved government records must not be empty.');
  });
  return records;
}

/** Validate the entire batch before returning a new world; failure changes nothing. */
export function assignSystemGovernments(
  world: WorldState,
  game: Environment,
  changes: readonly GovernmentAssignment[]
): WorldState {
  const assignments = validateGovernmentAssignments(changes, game);
  const records = new Map((world.governments ?? []).map(row => [row.systemId, row]));
  assignments.forEach(change => {
    const system =
      game.definition.systems.find(row => row.id === change.systemId) ??
      game.rules.governments?.additionalSystems?.find(row => row.id === change.systemId)!;
    const prior = records.get(change.systemId);
    const merged = {
      governmentId: change.governmentId === undefined ? prior?.governmentId : change.governmentId,
      opposingGovernmentId:
        change.opposingGovernmentId === undefined ? prior?.opposingGovernmentId : change.opposingGovernmentId,
      classificationId: change.classificationId === undefined ? prior?.classificationId : change.classificationId,
    };
    const record = {
      systemId: system.id,
      ...(merged.governmentId !== undefined && merged.governmentId !== system.governmentId
        ? { governmentId: merged.governmentId }
        : {}),
      ...(merged.opposingGovernmentId !== undefined && merged.opposingGovernmentId !== system.opposingGovernmentId
        ? { opposingGovernmentId: merged.opposingGovernmentId }
        : {}),
      ...(merged.classificationId !== undefined ? { classificationId: merged.classificationId } : {}),
    };
    if (Object.keys(record).length === 1) {
      records.delete(system.id);
      return;
    }
    records.set(system.id, record);
  });
  return freezeWorld({ ...world, governments: GovernmentsStateSchema.parse([...records.values()]) });
}
