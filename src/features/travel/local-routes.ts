import { z } from 'zod';
import type { GameModule } from '../../content/game-module';
import type { LifecycleDefinition } from '../../content/schemas/lifecycle-content';
import type { GameRules } from '../../simulation/contracts/game-rules';
import { devFreeze } from '../../simulation/dev-checks';
import { effectiveStations } from '../../simulation/features/effective-stations';
import { PositionSchema, UnsequencedNoticeSchema } from '../../simulation/model/entity-components';
import { isStationPresent } from '../../simulation/model/lifecycle-state';
import { commitWorld } from '../../simulation/model/world-schema';
import { canSelectNpc, selectPlayerEntity, type WorldState } from '../../simulation/model/world-state';
import type { LocalRouteDecision, LocalRouteObjectFacts } from './local-route-rules';
import { LocalRouteStateSchema, type LocalRouteState } from './local-route-state';
import { LocalRouteIntentSchema, type LocalRouteIntent } from './travel-request';

const definitionSchema = z
  .object({
    id: z.string().min(1),
    systemId: z.number().int().positive(),
    positionOffset: PositionSchema,
    initialAperturePercent: z.number().finite().min(0).max(100),
    aperture: z
      .object({
        minimumPercent: z.number().finite().min(0).max(100),
        stepPercent: z.number().finite().positive().max(100),
      })
      .strict(),
  })
  .strict();
type Environment = Pick<GameModule, 'rules'> & Readonly<{ definition: Pick<GameModule['definition'], 'systems'> }>;

export function validateLocalRouteDeclarations(rules: GameRules, systems: GameModule['definition']['systems']) {
  const objects = z.array(definitionSchema).parse(rules.localRoutes?.objects ?? []);
  if (objects.some(object => !validAperture(object.initialAperturePercent, object.aperture)))
    throw Error('Initial local route aperture must satisfy its declared minimum and step.');
  if (
    new Set(objects.map(object => `${object.systemId}:${object.id}`)).size !== objects.length ||
    objects.some(object => !systems.some(system => system.id === object.systemId))
  )
    throw Error('Local route objects must have unique identities in declared systems.');
  return objects;
}

function validAperture(
  value: number,
  aperture: { readonly minimumPercent: number; readonly stepPercent: number }
): boolean {
  return (
    value >= aperture.minimumPercent && value <= 100 && (value - aperture.minimumPercent) % aperture.stepPercent === 0
  );
}

export function createLocalRouteState(
  world: Pick<WorldState, 'tick'>,
  systemId: number,
  rules: GameRules,
  systems: GameModule['definition']['systems']
): LocalRouteState | undefined {
  if (!rules.localRoutes) return undefined;
  return devFreeze({
    enteredTick: world.tick,
    objects: validateLocalRouteDeclarations(rules, systems)
      .filter(object => object.systemId === systemId)
      .map(object => ({ id: object.id, aperturePercent: object.initialAperturePercent, openingSequence: 0 })),
  });
}

export function validateLocalRouteState(world: WorldState, game: Environment): void {
  if (Object.hasOwn(world, 'localRoutes') !== Boolean(game.rules.localRoutes))
    throw Error('Saved local route state differs from the selected capability.');
  if (!game.rules.localRoutes) return;
  const state = LocalRouteStateSchema.parse(world.localRoutes);
  const expected = validateLocalRouteDeclarations(game.rules, game.definition.systems).filter(
    object => object.systemId === selectPlayerEntity(world).location.systemId
  );
  if (
    state.enteredTick > world.tick ||
    state.objects.length !== expected.length ||
    state.objects.some(
      (object, index) =>
        object.id !== expected[index]?.id ||
        !validAperture(object.aperturePercent, expected[index]!.aperture) ||
        object.openingSequence > world.tick - state.enteredTick
    )
  )
    throw Error('Saved local route objects differ from the current visit.');
}

/** Placement comes from declarations; saved state contains only changing facts. */
export function selectLocalRouteObjects(world: WorldState, rules: GameRules): readonly LocalRouteObjectFacts[] | null {
  if (!rules.localRoutes) return null;
  if (!world.localRoutes) throw Error('Local route state is unavailable.');
  const player = selectPlayerEntity(world);
  const planet = world.entities.find(entity => entity.kind === 'planet');
  if (!planet) throw Error('Local routes require the current planet.');
  return devFreeze(
    world.localRoutes.objects.map(object => {
      const definition = rules.localRoutes!.objects.find(
        row => row.systemId === player.location.systemId && row.id === object.id
      );
      if (!definition) throw Error('Local object declaration is unavailable.');
      return {
        systemId: player.location.systemId,
        object,
        ageTicks: world.tick - world.localRoutes!.enteredTick,
        position: {
          x: planet.location.position.x + definition.positionOffset.x,
          y: planet.location.position.y + definition.positionOffset.y,
        },
        playerDefinitionId: player.definitionId,
        playerPosition: player.location.position,
        playerHeadingDegrees: player.location.rotationDegrees,
        cameraZoom: world.cameraZoom,
      };
    })
  );
}

export function advanceLocalRoutes(world: WorldState, rules: GameRules): WorldState {
  if (!rules.localRoutes || !world.localRoutes?.objects.length) return world;
  const objects = selectLocalRouteObjects(world, rules)!.map(facts => {
    const result = rules.localRoutes!.updateAperture(facts);
    if (
      !Number.isFinite(result.aperturePercent) ||
      result.aperturePercent < 0 ||
      result.aperturePercent > 100 ||
      typeof result.opened !== 'boolean' ||
      (result.opened && result.aperturePercent <= facts.object.aperturePercent)
    )
      throw Error('Invalid local route aperture update.');
    const openingSequence = facts.object.openingSequence + Number(result.opened);
    if (!Number.isSafeInteger(openingSequence)) throw Error('Local route opening sequence exhausted.');
    return { ...facts.object, aperturePercent: result.aperturePercent, openingSequence };
  });
  return commitWorld({ ...world, localRoutes: { ...world.localRoutes, objects } });
}

/** Only live actors and effective completed station records authorize a hail. */
export function resolveLocalRoute(
  world: WorldState,
  environment: Readonly<{
    rules: GameRules;
    systems: GameModule['definition']['systems'];
    lifecycle?: LifecycleDefinition | undefined;
  }>,
  input: LocalRouteIntent,
  acceptedAperture?: number
): LocalRouteDecision {
  const parsed = LocalRouteIntentSchema.safeParse(input);
  if (!parsed.success || !environment.rules.localRoutes || world.status !== 'active') return { kind: 'unavailable' };
  const intent = parsed.data;
  const player = selectPlayerEntity(world);
  if (
    player.location.systemId !== intent.originSystemId ||
    !world.entities.some(
      entity =>
        entity.kind === 'planet' &&
        entity.id === intent.originPlanetEntityId &&
        entity.location.systemId === intent.originSystemId
    )
  )
    return { kind: 'unavailable' };
  if (intent.kind === 'object-release') {
    const facts = selectLocalRouteObjects(world, environment.rules)?.find(row => row.object.id === intent.objectId);
    if (!facts) return { kind: 'unavailable' };
    const result = environment.rules.localRoutes.resolveRelease(
      devFreeze({
        ...facts,
        object: acceptedAperture === undefined ? facts.object : { ...facts.object, aperturePercent: acceptedAperture },
        progression: world.progression,
      })
    );
    if (result.kind === 'refused') return { kind: 'refused', notice: UnsequencedNoticeSchema.parse(result.notice) };
    if (result.kind === 'unavailable') return result;
    if (result.kind !== 'route' || !environment.systems.some(system => system.id === result.destinationSystemId))
      throw Error('Local route returned an undeclared destination.');
    return result;
  }
  const station = world.entities.find(entity => entity.id === intent.stationEntityId);
  if (
    !station ||
    station.kind !== 'station' ||
    station.construction === 'pending' ||
    station.location.systemId !== player.location.systemId ||
    !canSelectNpc(world, station) ||
    !environment.rules.localRoutes.stationStructureDefinitionIds.includes(station.definitionId)
  )
    return { kind: 'unavailable' };
  const constructed = world.construction?.stations.find(record => record.id === station.stationId);
  const lifecycleRecord = environment.lifecycle?.stationRecords.find(
    record => record.homeSystemId === player.location.systemId && record.stationPlacementId === station.stationId
  );
  if (lifecycleRecord && !isStationPresent(lifecycleRecord, world.lifecycle)) return { kind: 'unavailable' };
  if (
    constructed &&
    (constructed.phase.kind !== 'complete' ||
      constructed.hiddenUntilEntry ||
      !world.construction?.deployments.some(link => link.stationId === constructed.id && link.entityId === station.id))
  )
    return { kind: 'unavailable' };
  const system = environment.systems.find(row => row.id === player.location.systemId);
  const record =
    system &&
    effectiveStations(system, world.construction, environment.rules.construction).find(
      row => row.id === station.stationId && row.structureDefinitionId === station.definitionId
    );
  if (!record?.destinationSystemId || !environment.systems.some(row => row.id === record.destinationSystemId))
    return { kind: 'unavailable' };
  return { kind: 'route', destinationSystemId: record.destinationSystemId };
}
