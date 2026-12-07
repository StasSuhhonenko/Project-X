import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { assignSystemGovernments } from '@engine/features/governments/governments';
import { selectRouteView } from '@engine/features/travel/route-view';
import { createSaveSnapshot, parseSaveSnapshot } from '@engine/persistence/save-snapshot';
import {
  applyLifecycleHit,
  createLifecycleDefinitions,
  prepareActorHit,
} from '@engine/simulation/features/lifecycle-hit';
import { submitTextCommand } from '@engine/simulation/features/text-command';
import { createEncounterActor } from '@engine/simulation/model/encounter-actor';
import { parseWorldState, selectPlayerEntity } from '@engine/simulation/model/world-state';
import { createMapReadModel } from '../features/travel/ui/map/map-read-model';
import pack from '../public/game/module.json';
import { rules } from '../rules';

function setup() {
  const game = createGameModule(pack, rules);
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  return { game, store, world: store.getState().world! };
}

describe('BM1 current government census consumers', () => {
  it('restores saved colours for both nonspatial map markers without creating destinations', () => {
    const { game, store, world } = setup();
    const assigned = assignSystemGovernments(world, game, [
      { systemId: 33, classificationId: 4 },
      { systemId: 47, classificationId: 1 },
    ]);
    const restored = parseSaveSnapshot(createSaveSnapshot(assigned, 'earth-officer', game), game).world;
    const route = selectRouteView({ ...store.getState(), world: restored }, game)!;
    const map = createMapReadModel(route, null, 'current');
    expect(map.markers.find(row => row.systemId === 33)?.classificationId).toBe(4);
    expect(map.markers.find(row => row.systemId === 47)?.classificationId).toBe(1);
    expect(route.destinations.some(row => row.systemId === 33 || row.systemId === 47)).toBe(false);
  });

  it('keeps unsurveyed hover data hidden when a cheat writes its colour', () => {
    const { game, store, world } = setup();
    const cheated = submitTextCommand(world, game, { text: 'earthownsall' }).world;
    const route = selectRouteView({ ...store.getState(), world: cheated }, game)!;
    const map = createMapReadModel(route, 2, 'current', 0, game.definition.governments);
    expect(map.markers.find(row => row.systemId === 2)?.classificationId).toBe(2);
    expect(map.text).toContain('You have not visited this system, no data is on file.');
    expect(map.text).not.toContain('Population:');
    expect(map.text).not.toContain('Strength:');
    expect(createMapReadModel(route, 1, 'current', 0, game.definition.governments).text).toContain('Population:');
  });

  it('settles Earth ship death penalties in both slots after their ownership changes', () => {
    const { game, world } = setup();
    const cheated = submitTextCommand(world, game, { text: 'getinthebooth' }).world;
    const player = selectPlayerEntity(cheated);
    const actor = createEncounterActor(
      cheated.nextEntitySequence,
      1,
      game.catalog.getShipDefinition(21)!,
      1,
      { name: 'Census patrol', raceId: null },
      { position: player.location.position, rotationDegrees: 0 },
      player.id
    );
    const candidate = parseWorldState({
      ...cheated,
      nextEntitySequence: cheated.nextEntitySequence + 1,
      entities: [...cheated.entities, { ...actor, condition: { hull: 1, shields: 0 } }],
    });
    const definitions = createLifecycleDefinitions(game.catalog);
    const hit = prepareActorHit(
      candidate,
      actor.id,
      { kind: 'player' },
      1,
      game.catalog.getWeaponDefinition(1)!,
      player.location.position,
      1,
      game.rules,
      definitions,
      game.definition.systems,
      game.definition.lifecycle
    )!;
    expect(hit.remainingStrength).toBe(0);
    const settled = applyLifecycleHit(candidate, hit, definitions, game.definition.progression);
    [33, 47].forEach(systemId => {
      const before = candidate.lifecycle.systemStanding.find(row => row.systemId === systemId)!.value;
      expect(settled.lifecycle.systemStanding.find(row => row.systemId === systemId)?.value).toBe(before - 1);
    });
  });
});
