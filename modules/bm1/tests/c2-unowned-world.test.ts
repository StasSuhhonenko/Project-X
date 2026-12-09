/** Real travel and validated save continuation for unowned ordinary worlds.
 * Funding changes authored fuel only; Harman's initialization is explicitly a
 * test-authored start because the real nebula entry guard remains in force. */
import { describe, expect, it } from 'vitest';
import { createAppStore, type AppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { selectRouteView } from '@engine/features/travel/route-view';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import { selectPlanetContactView } from '@engine/ui/contact-view';
import { createContactReadModel } from '../features/contact/ui/contact-read-model';
import { createMapReadModel } from '../features/travel/ui/map/map-read-model';
import { unownedWorldContent } from '../world/unowned-world-content';
import { createFundedEarthGame } from './c2f-acceptance-pilot';
import { withoutEncounterShips } from './population';

const game = createFundedEarthGame();
const ids = unownedWorldContent.systems.map(row => row.systemId);
function travel(store: AppStore, systemId: number) {
  store.getState().selectDestination({ destinationSystemId: systemId });
  const arrival = store.getState().travelToSelectedDestination();
  expect(arrival).not.toBeNull();
  store.getState().finishTravel(arrival!);
}

describe('unowned ordinary systems', () => {
  it('completes ordinary spatial coverage without generating stations on unowned worlds or exposing special systems', () => {
    expect(game.definition.systems.map(system => system.id).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 52 }, (_, index) => index + 1).filter(id => ![33, 47, 51, 52].includes(id))
    );
    expect(game.definition.governments.some(government => government.id === 0)).toBe(false);
    expect(game.definition.lifecycle!.stationRecords).toHaveLength(159);
    // System strength persists on every supported world. Station
    // records and initial populations stay unchanged; no defenders are added.
    expect(ids.every(id => game.definition.lifecycle!.strengthSystemIds.includes(id))).toBe(true);
    expect(game.definition.starts.every(start => start.systemStandingDefaults?.length === 51)).toBe(true);
  });

  it.each(ids)('system%s retains absent government, original presentation and authored zero facts', systemId => {
    const system = game.definition.systems.find(row => row.id === systemId)!;
    expect(system).toMatchObject({
      governmentId: null,
      opposingGovernmentId: null,
      initialStrength: 0,
      initialPopulationBillions: 0,
      priceVariationFactor: 0,
      stations: [],
    });
    expect(system.planet.offeredEntityDefinitionIds).toEqual([null, null, null, null, null, null]);
    const definition = {
      ...game.definition,
      starts: game.definition.starts.map(start => {
        if (start.id !== 'earth-officer') return start;
        const { npcSpawn: unused, ...rest } = start;
        void unused;
        return { ...rest, player: { ...start.player, systemId } };
      }),
    };
    const authored = createGameModule(definition, game.rules),
      store = createAppStore(authored);
    store.getState().startGame('earth-officer');
    const snapshot = store.getState().captureSaveSnapshot();
    expect(withoutEncounterShips(snapshot.world).map(entity => entity.kind)).toEqual(['player-ship', 'planet']);
    expect(snapshot.world.lifecycle.activeStationVisit).toBeNull();
    expect(snapshot.world.lifecycle.stationSpawnSlots).toBeNull();
    const contact = createContactReadModel(
      selectPlanetContactView(store.getState(), authored.definition)!,
      authored.definition
    );
    expect(contact.texts).toMatchObject({ commname: system.name, govttype: 'None', strength: 'Strength: 0' });
    expect(contact.asset).toBe(`contact-planet-${systemId}.svg`);
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(snapshot)));
    expect(store.getState().captureSaveSnapshot()).toEqual(snapshot);
    const map = createMapReadModel(selectRouteView(store.getState(), authored)!, null, 'current');
    expect(map.texts[`planet${systemId}`]).toBe(systemId === 26 ? 'Konael' : system.name);
    expect(map.text).toContain(system.name);
    // Population is the existing authoritative repair guard. Even damaged hull
    // cannot manufacture repair access or charge funds on an uninhabited world.
    const damaged = {
      ...snapshot,
      world: {
        ...snapshot.world,
        entities: snapshot.world.entities.map(entity =>
          entity.kind === 'player-ship'
            ? { ...entity, condition: { ...entity.condition, hull: entity.condition.hull - 1 } }
            : entity
        ),
      },
    };
    store.getState().restoreSaveSnapshot(damaged);
    const before = store.getState().world;
    store.getState().beginRepair();
    expect(store.getState().world).toBe(before);
  });

  it.each([10, 17, 24, 26])(
    'real entry, rollback, active reload and revisit preserve system%s as unowned',
    systemId => {
      const store = createAppStore(game);
      store.getState().startGame('earth-officer');
      const initial = store.getState().captureSaveSnapshot();
      store.getState().selectDestination({ destinationSystemId: systemId });
      const departure = store.getState().world,
        arrival = store.getState().travelToSelectedDestination()!;
      expect(arrival).not.toBeNull();
      store.getState().rollbackFailedTravel(arrival);
      expect(store.getState().world).toBe(departure);
      const retry = store.getState().travelToSelectedDestination()!;
      expect(retry).toEqual(arrival);
      store.getState().finishTravel(retry);
      const snapshot = store.getState().captureSaveSnapshot();
      expect(withoutEncounterShips(snapshot.world)).toHaveLength(2);
      expect(snapshot.world.lifecycle.systemStanding).toEqual(initial.world.lifecycle.systemStanding);
      expect(snapshot.world.lifecycle.systemStrength).toEqual(initial.world.lifecycle.systemStrength);
      store.getState().restoreSaveSnapshot(snapshot);
      expect(store.getState().captureSaveSnapshot()).toEqual(snapshot);
      // Ownership stays authoritative content, never a new mutable planet field.
      const forgedOwner = {
        ...snapshot,
        world: {
          ...snapshot.world,
          entities: snapshot.world.entities.map(entity =>
            entity.kind === 'planet' ? { ...entity, governmentId: 1 } : entity
          ),
        },
      };
      const live = store.getState().world;
      expect(() => store.getState().restoreSaveSnapshot(forgedOwner)).toThrow();
      expect(store.getState().world).toBe(live);
      const invalid = { ...snapshot, module: { ...snapshot.module, schemaVersion: 14 } };
      const before = store.getState().world;
      expect(() => store.getState().restoreSaveSnapshot(invalid)).toThrow();
      expect(store.getState().world).toBe(before);
      travel(store, 1);
      travel(store, systemId);
      expect(withoutEncounterShips(store.getState().world!)).toHaveLength(2);
      expect(selectPlayerEntity(store.getState().world!).location.systemId).toBe(systemId);
      expect(store.getState().world!.lifecycle.systemStanding).toEqual(initial.world.lifecycle.systemStanding);
    }
  );

  it('retains Harman nebula refusal without spending, changing date or publishing an arrival', () => {
    const store = createAppStore(game);
    store.getState().startGame('earth-officer');
    store.getState().selectDestination({ destinationSystemId: 32 });
    expect(selectRouteView(store.getState(), game)!.departureStatus).toBe('rule-refused');
    const before = store.getState().world;
    expect(store.getState().travelToSelectedDestination()).toBeNull();
    expect(store.getState().world).toBe(before);
  });
});
