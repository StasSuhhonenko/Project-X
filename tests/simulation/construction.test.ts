/** Construction acceptance uses independent policies, never concrete game data. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import data from '../../modules/demo/public/game/module.json';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { createTravelPresentation } from '../../src/features/travel/travel-presentation-view';
import { createSaveSnapshot, parseSaveSnapshot } from '../../src/persistence/save-snapshot';
import { nextRandomInteger } from '../../src/random/seeded-random';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import type { PlanPurchaseContext } from '../../src/simulation/contracts/construction-rules';
import {
  advanceConstruction,
  appendGeneratedStation,
  purchasePlan,
  startConstruction,
} from '../../src/simulation/features/construction';
import { effectivePresentationDefinition, effectiveStations } from '../../src/simulation/features/effective-stations';
import {
  applyLifecycleHit,
  createLifecycleDefinitions,
  prepareActorHit,
} from '../../src/simulation/features/lifecycle-hit';
import { isSelectableWorldEntity, parseWorldState, selectPlayerEntity } from '../../src/simulation/model/world-state';
import { createStartConstructionIntent, selectConstructionView } from '../../src/ui/construction-view';
import { ContactReadout } from '../../src/ui/contact-readout';
import { selectSelectedContactView } from '../../src/ui/contact-selector';
import { selectSpatialOverview } from '../../src/ui/spatial-overview-view';
import { selectTargetPanelView, TargetReadout } from '../../src/ui/target-panel';
import { createConstructionFixture } from '../fixtures/construction-module';
import { rules } from '../fixtures/quiet-demo-rules';

function setup(...fixture: Parameters<typeof createConstructionFixture>) {
  const game = createConstructionFixture(...fixture),
    store = createAppStore(game);
  store.getState().startGame('surveyor');
  const view = () => selectConstructionView(store.getState(), game)!;
  const station = store.getState().world!.entities.find(entity => entity.kind === 'station')!;
  store.getState().selectTarget(station.id);
  const buy = () => store.getState().purchasePlan(view().offers[0]!.purchaseIntent);
  const begin = (name = 'Duplicate') =>
    store.getState().startConstruction(createStartConstructionIntent(view(), 0, name, null)!);
  const jump = (id: number) => {
    store.getState().selectDestination({ destinationSystemId: id });
    const arrived = store.getState().travelToSelectedDestination()!;
    expect(arrived).not.toBeNull();
    store.getState().finishTravel(arrived);
    return arrived;
  };
  return { game, store, view, buy, begin, jump };
}

function addInertStructure(content: typeof data) {
  const platform = content.content.entityDefinitions.find(entity => entity.id === 2)!;
  content.content.entityDefinitions.push({ ...platform, id: 902, maximumHull: 0, maximumShields: 0 });
}

describe('optional station construction', () => {
  it('appends generated sites without payment, plans, standing, actors or random draws; duplicate names are independent', () => {
    const { game, store } = setup();
    const world = store.getState().world!;
    const request = {
      structureDefinitionId: 2,
      name: 'Survey',
      positionOffset: { x: -9, y: 8 },
      rotationDegrees: 359,
      initialProgress: -2.5,
    };
    const next = appendGeneratedStation(appendGeneratedStation(world, game, 1, request), game, 1, request);
    expect(next.construction!.stations.map(row => row.id)).toEqual(['constructed-1', 'constructed-2']);
    expect(next.construction!.stations.every(row => row.name === 'Survey' && row.hiddenUntilEntry)).toBe(true);
    expect(next.construction!.nextStationSequence).toBe(3);
    expect(next.construction!.revision).toBe(world.construction!.revision + 2);
    expect(next.construction!.plans).toEqual(world.construction!.plans);
    expect(next.entities).toEqual(world.entities);
    expect(next.lifecycle).toEqual(world.lifecycle);
    expect(next.randomState).toBe(world.randomState);
    expect(parseSaveSnapshot(createSaveSnapshot(next, 'surveyor', game), game).world).toEqual(next);
  });

  it.each([
    { structureDefinitionId: 999 },
    { structureDefinitionId: 1 },
    { initialProgress: 0 },
    { initialProgress: Infinity },
    { name: '' },
    { positionOffset: { x: NaN, y: 0 } },
    { rotationDegrees: Infinity },
    { hiddenUntilEntry: false },
    { destinationSystemId: 2 },
  ])('rejects malformed or unavailable generated-site input %j atomically', invalid => {
    const { game, store } = setup();
    const world = store.getState().world!;
    const before = JSON.stringify(world);
    const request = {
      structureDefinitionId: 2,
      name: 'Survey',
      positionOffset: { x: 0, y: 0 },
      rotationDegrees: 0,
      initialProgress: -2.5,
      ...invalid,
    };
    expect(() => appendGeneratedStation(world, game, 1, request)).toThrow();
    expect(JSON.stringify(world)).toBe(before);
  });

  it('cannot append generated sites without the optional construction capability', () => {
    const game = createGameModule(data, rules);
    const store = createAppStore(game);
    store.getState().startGame('surveyor');
    const world = store.getState().world!;
    expect(() =>
      appendGeneratedStation(world, game, 1, {
        structureDefinitionId: 2,
        name: 'Survey',
        positionOffset: { x: 0, y: 0 },
        rotationDegrees: 0,
        initialProgress: -2,
      })
    ).toThrow();
    expect(store.getState().world).toBe(world);
    expect(world).not.toHaveProperty('construction');
  });

  it('allows inert structures in the catalog but rejects an authored plan offer for one', () => {
    const game = createConstructionFixture({}, false, addInertStructure);
    expect(game.catalog.getStructureDefinition(902)).toMatchObject({ maximumHull: 0, maximumShields: 0 });
    expect(() =>
      createConstructionFixture({}, false, content => {
        addInertStructure(content);
        Object.assign(content.systems[0]!.stations[0]!, { planOffers: [902, null, null, null, null, null] });
      })
    ).toThrow('Invalid station plan offer');
  });

  it('refuses an inert plan from completed station services before payment or publication', () => {
    const { store, buy, begin, jump } = setup(
      {
        stationServices: () => ({
          shipOffers: [null, null, null, null, null, null],
          equipmentOffers: [null, null, null, null, null, null],
          planOffers: [902, null, null, null, null, null],
          commodityMarketSlots: [],
        }),
      },
      false,
      addInertStructure
    );
    expect(buy()).toBe(true);
    expect(begin()).toBe(true);
    jump(2);
    const arrived = jump(1);
    const station = arrived.construction!.deployments[0]!;
    store.getState().selectTarget(station.entityId);
    const before = store.getState().world!;
    const snapshot = store.getState().captureSaveSnapshot();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    const accepted = store.getState().purchasePlan({
      sessionRevision: store.getState().sessionRevision,
      revision: before.construction!.revision,
      stationEntityId: station.entityId,
      offerIndex: 0,
      structureDefinitionId: 902,
    });
    unsubscribe();
    expect(accepted).toBe(false);
    expect(listener).not.toHaveBeenCalled();
    expect(store.getState().world).toBe(before);
    expect(store.getState().captureSaveSnapshot()).toEqual(snapshot);
  });

  it.each([
    [13, 0],
    [0, 13],
  ])('buys, completes and restores a plan with hull %s and shields %s', (hull, shields) => {
    const { game, buy, begin, jump } = setup({}, false, content => {
      const platform = content.content.entityDefinitions.find(entity => entity.id === 2)!;
      Object.assign(platform, { maximumHull: hull, maximumShields: shields });
    });
    expect(buy()).toBe(true);
    expect(begin()).toBe(true);
    jump(2);
    const arrived = jump(1);
    const snapshot = createSaveSnapshot(arrived, 'surveyor', game);
    expect(parseSaveSnapshot(snapshot, game).world).toEqual(arrived);
    expect(arrived.construction!.plans[0]).toBe(2);
    const station = arrived.construction!.deployments[0]!;
    expect(arrived.entities.find(entity => entity.id === station.entityId)).toMatchObject({
      combat: { maximumStrength: 13 },
    });
  });

  it('rejects a saved plan referencing an inert structure', () => {
    const { game, store } = setup({}, false, addInertStructure);
    const snapshot = structuredClone(store.getState().captureSaveSnapshot());
    const forged = {
      ...snapshot,
      world: {
        ...snapshot.world,
        construction: {
          ...snapshot.world.construction!,
          plans: [902, ...snapshot.world.construction!.plans.slice(1)],
        },
      },
    };
    expect(() => parseSaveSnapshot(forged, game)).toThrow('Saved construction definition is unavailable');
  });

  it('posts each ore refusal and accepts the same draft once resources become available', () => {
    const { game, store, view, buy } = setup();
    expect(buy()).toBe(true);
    const bought = store.getState().world!;
    const player = selectPlayerEntity(bought);
    const poor = parseWorldState({
      ...bought,
      entities: bought.entities.map(entity =>
        entity.id === player.id
          ? { ...player, inventory: { ...player.inventory, resources: { ...player.inventory.resources, credits: 0 } } }
          : entity
      ),
    });
    const draft = createStartConstructionIntent(view(), 0, 'Retained draft', null)!;
    const attempt = (world: typeof poor) => startConstruction(world, game, draft.sessionRevision, draft);
    const first = attempt(poor);
    const second = attempt(first);
    const firstNotice = selectPlayerEntity(first).feedback.notice!;
    expect(firstNotice.code).toBe('construction-insufficient');
    expect(selectPlayerEntity(second).feedback.notice).toEqual({ ...firstNotice, sequence: firstNotice.sequence + 1 });
    [first, second].forEach(refused => {
      expect(refused.construction).toEqual(poor.construction);
      expect(refused.randomState).toBe(poor.randomState);
      expect(selectPlayerEntity(refused).inventory).toEqual(selectPlayerEntity(poor).inventory);
    });
    const funded = parseWorldState({
      ...second,
      entities: second.entities.map(entity =>
        entity.id === player.id ? { ...entity, inventory: player.inventory } : entity
      ),
    });
    const built = attempt(funded);
    expect(built.construction!.stations).toHaveLength(1);
    expect(built.construction!.revision).toBe(draft.revision + 1);
    expect(selectPlayerEntity(built).inventory.resources.credits).toBe(player.inventory.resources.credits! - 10);
    expect(attempt(built)).toBe(built);
    expect(buy()).toBe(true);
    const edited = store.getState().world!;
    expect(attempt(edited)).toBe(edited);
  });

  it('quotes offers through the purchase policy with realized equipment and resources', () => {
    const evaluatePlanPurchase = vi.fn((context: PlanPurchaseContext) => ({
      price: { resourceId: 'credits', amount: context.resources.credits! / 10 + (context.marketAdjustment ?? 0) },
      accepted: true,
    }));
    const { game, store, view, buy } = setup({ evaluatePlanPurchase });
    const player = selectPlayerEntity(store.getState().world!);
    const offer = view().offers[0]!;
    expect(offer.price).toEqual({
      resourceId: 'credits',
      amount: player.inventory.resources.credits! / 10 + (player.equipment?.marketAdjustment ?? 0),
    });
    expect(evaluatePlanPurchase).toHaveBeenLastCalledWith(
      expect.objectContaining({
        resources: player.inventory.resources,
        marketAdjustment: player.equipment?.marketAdjustment ?? null,
        system: game.definition.systems[0],
        structure: game.catalog.getStructureDefinition(offer.structureDefinitionId),
      })
    );
    expect(buy()).toBe(true);
    expect(selectPlayerEntity(store.getState().world!).inventory.resources.credits).toBe(
      player.inventory.resources.credits! - offer.price.amount
    );
  });

  it('preserves exact absence, RNG, tick and saved-key contracts for the demo', () => {
    const game = createGameModule(data, rules),
      store = createAppStore(game);
    store.getState().startGame('surveyor');
    const world = store.getState().world!;
    expect(selectConstructionView(store.getState(), game)).toBeNull();
    expect('construction' in world).toBe(false);
    expect(advanceConstruction(world, game, 100)).toEqual({ construction: undefined, notices: [] });
    expect('construction' in createSaveSnapshot(world, 'surveyor', game).world).toBe(false);
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect('construction' in store.getState().world!).toBe(false);
  });

  it('owns nine positions with holes, duplicates, silent full refusal and stale intent rejection', () => {
    const { store, view, buy } = setup();
    const old = view().offers[0]!.purchaseIntent;
    expect(buy()).toBe(true);
    expect(store.getState().purchasePlan(old)).toBe(false);
    expect(buy()).toBe(true);
    expect(store.getState().deletePlan(view().plans[0]!.deleteIntent)).toBe(true);
    expect(view().plans[0]).toBeNull();
    expect(view().plans[1]!.structureDefinitionId).toBe(2);
    expect(buy()).toBe(true);
    Array.from({ length: 7 }).forEach(() => expect(buy()).toBe(true));
    const full = store.getState().world;
    expect(buy()).toBe(false);
    expect(store.getState().world).toBe(full);
    expect(view().plans).toHaveLength(9);
    expect(selectPlayerEntity(full!).inventory.resources.credits).toBe(230);
  });

  it('creates an inert site atomically, continues placement RNG, applies standing and keeps the plan', () => {
    const { game, store, view, buy, begin } = setup();
    buy();
    const before = store.getState().world!,
      intent = createStartConstructionIntent(view(), 0, 'Duplicate', null)!;
    let publications = 0;
    const stop = store.subscribe(() => publications++);
    expect(begin()).toBe(true);
    stop();
    const world = store.getState().world!,
      site = world.entities.find(entity => entity.kind === 'station' && entity.construction)!;
    expect(publications).toBe(1);
    expect(isSelectableWorldEntity(site)).toBe(false);
    expect(site).toMatchObject({ combat: null });
    expect(() => store.getState().selectTarget(site.id)).toThrow('not a selectable target');
    expect(world.specialActorSlots).not.toContain(site.id);
    expect(view().sites[0]).toMatchObject({ entityId: site.id, remainingDays: 2.5 });
    expect(selectSpatialOverview(store.getState(), game.definition).find(row => row.id === site.id)?.construction).toBe(
      'pending'
    );
    expect(world.randomState).toBe(nextRandomInteger(before.randomState, 360).state);
    expect(world.construction!.plans[0]).toBe(2);
    expect(world.lifecycle.systemStanding.find(entry => entry.systemId === 1)?.value).toBe(2);
    expect(store.getState().startConstruction(intent)).toBe(false);
    expect(
      startConstruction(
        world,
        game,
        store.getState().sessionRevision + 1,
        createStartConstructionIntent(view(), 0, 'Stale', null)!
      )
    ).toBe(world);
    expect(parseSaveSnapshot(createSaveSnapshot(world, 'surveyor', game), game).world).toEqual(world);
    store.getState().selectTarget(null);
    Array.from({ length: selectPlayerEntity(world).armament.cooldownRemainingFrames }, () =>
      store.getState().advanceWorld(IDLE_PLAYER_CONTROLS)
    );
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true });
    expect(selectPlayerEntity(store.getState().world!).armament.shotSequence).toBe(0);
    expect(selectSelectedContactView(store.getState())).toBeNull();
  });

  it('progresses by raw days, completes on arrival exactly once, preserves remote sites and rolls back exactly', () => {
    const { game, store, buy, begin, jump } = setup();
    buy();
    begin('First');
    begin('Second');
    jump(2);
    expect(store.getState().world!.construction!.stations.map(station => station.phase)).toEqual([
      { kind: 'pending', progress: -1.25 },
      { kind: 'pending', progress: -1.25 },
    ]);
    store.getState().selectDestination({ destinationSystemId: 1 });
    const departure = store.getState().world!,
      arrival = store.getState().travelToSelectedDestination()!;
    expect(arrival.construction!.stations.every(station => station.phase.kind === 'complete')).toBe(true);
    expect(
      arrival.entities.filter(entity => entity.kind === 'station' && entity.stationId.startsWith('constructed-'))
    ).toHaveLength(2);
    expect(
      createTravelPresentation(departure, arrival, game, null, 1, 0).arrivalNotices?.map(notice => notice.message)
    ).toEqual(['First completed in Quiet Reach.', 'Second completed in Quiet Reach.']);
    store.getState().rollbackFailedTravel(arrival);
    expect(store.getState().world).toBe(departure);
    const completed = jump(1);
    expect(parseSaveSnapshot(createSaveSnapshot(completed, 'surveyor', game), game).world).toEqual(completed);
    const ids = completed.construction!.deployments.map(link => link.entityId);
    jump(2);
    const revisit = jump(1);
    expect(revisit.arrivalNotices).toEqual([]);
    expect(revisit.construction!.deployments.map(link => link.entityId)).not.toEqual(ids);
    expect(effectiveStations(game.definition.systems[0]!, revisit.construction, game.rules.construction)).toHaveLength(
      3
    );
  });

  it('rejects forged dynamic presence without weakening authored placement checks', () => {
    const { game, store, buy, begin } = setup();
    buy();
    begin();
    const snapshot = structuredClone(createSaveSnapshot(store.getState().world!, 'surveyor', game));
    const forged = {
      ...snapshot,
      world: { ...snapshot.world, construction: { ...snapshot.world.construction!, plans: [999] } },
    };
    expect(() => parseSaveSnapshot(forged, game)).toThrow();
    const actor = snapshot.world.entities.find(entity => entity.kind === 'station' && entity.construction)!;
    expect(() =>
      parseSaveSnapshot(
        {
          ...snapshot,
          world: {
            ...snapshot.world,
            entities: snapshot.world.entities.map(entity =>
              entity.id === actor.id
                ? { ...actor, location: { ...actor.location, position: { x: 999, y: 0 } } }
                : entity
            ),
          },
        },
        game
      )
    ).toThrow();
    expect(() =>
      parseWorldState({ ...snapshot.world, construction: { ...snapshot.world.construction!, deployments: [] } })
    ).toThrow();
  });

  it('destroys only the stable completed identity and never respawns a same-name station', () => {
    const { game, store, buy, begin, jump } = setup({}, true);
    buy();
    begin();
    begin();
    jump(2);
    const world = jump(1);
    const link = world.construction!.deployments[0]!,
      player = selectPlayerEntity(world);
    // The death owner calls the module policy for constructed stations too, with
    // their own identity and the post-death local census (the other complete
    // station survives, so 1).
    const seen: unknown[] = [];
    const rules = {
      ...game.rules,
      resolveLifecycleHit: (context: Parameters<NonNullable<typeof game.rules.resolveLifecycleHit>>[0]) => {
        seen.push({ identity: context.actor.stationIdentity, census: context.remainingConstructedStationCount });
        return game.rules.resolveLifecycleHit!(context);
      },
    };
    const prepared = prepareActorHit(
      world,
      link.entityId,
      { kind: 'player' },
      1,
      { ...game.catalog.getWeaponDefinition(101)!, baseDamage: 100000 },
      player.location.position,
      world.cameraZoom,
      rules,
      createLifecycleDefinitions(game.catalog),
      game.definition.systems,
      game.definition.lifecycle
    );
    const dead = applyLifecycleHit(
      world,
      prepared,
      createLifecycleDefinitions(game.catalog),
      game.definition.progression
    );
    expect(seen).toEqual([{ identity: { kind: 'constructed', stationId: link.stationId }, census: 1 }]);
    // The fixture policy's death standing (-3) settles through the normal owner.
    expect(dead.lifecycle.systemStanding.find(entry => entry.systemId === player.location.systemId)?.value).toBe(-3);
    expect(dead.construction!.stations.map(station => station.phase.kind)).toEqual(['destroyed', 'complete']);
    expect(dead.construction!.deployments).toHaveLength(2);
    expect(parseSaveSnapshot(createSaveSnapshot(dead, 'surveyor', game), game).world).toEqual({
      ...dead,
      actorDeathEvents: [],
    });
    store.getState().restoreSaveSnapshot(createSaveSnapshot(dead, 'surveyor', game));
    jump(2);
    const revisit = jump(1);
    expect(revisit.construction!.stations.map(station => station.phase.kind)).toEqual(['destroyed', 'complete']);
    expect(revisit.entities.filter(entity => entity.kind === 'station' && entity.stationId === link.stationId)).toEqual(
      []
    );
    expect(revisit.construction!.deployments.map(deployment => deployment.stationId)).toEqual(['constructed-2']);
  });

  it('selects and inspects a completed station, then damages and destroys it through player fire', () => {
    const { game, store, buy, begin, jump } = setup({}, true);
    expect(buy()).toBe(true);
    expect(begin('Survey Platform')).toBe(true);
    jump(2);
    const arrival = jump(1);
    const link = arrival.construction!.deployments[0]!;
    const built = arrival.entities.find(entity => entity.kind === 'station' && entity.id === link.entityId);
    if (!built || built.kind !== 'station' || !built.combat) throw Error('Expected a completed combat station.');
    expect(game.definition.lifecycle?.mutableStationRecordIds).not.toContain(built.combat.recordId);
    store.getState().selectTarget(built.id);

    const selectedContact = selectSelectedContactView(store.getState());
    expect(selectedContact).toMatchObject({ kind: 'station', id: built.id, stationId: link.stationId });
    const definition = effectivePresentationDefinition(arrival.construction, game);
    expect(
      renderToStaticMarkup(createElement(ContactReadout, { definition, selectedContact, planetContact: null }))
    ).toContain('Survey Platform');
    expect(
      renderToStaticMarkup(
        createElement(TargetReadout, { definition, target: selectTargetPanelView(store.getState()) })
      )
    ).toContain('Survey Platform');

    const fire = () => store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true });
    Array.from({ length: selectPlayerEntity(arrival).armament.cooldownRemainingFrames }, () =>
      store.getState().advanceWorld(IDLE_PLAYER_CONTROLS)
    );
    const playerBefore = selectPlayerEntity(store.getState().world!);
    fire();
    const hit = store.getState().world!;
    const weapon = game.catalog.getWeaponDefinition(101)!;
    expect(selectPlayerEntity(hit).armament.lastAcceptedShot).toMatchObject({ targetEntityId: built.id, sequence: 1 });
    expect(selectPlayerEntity(hit).condition.energy).toBeLessThan(playerBefore.condition.energy);
    expect(hit.entities.find(entity => entity.id === built.id)).toMatchObject({
      combat: { strength: built.combat.strength - weapon.baseDamage },
    });

    const remainingShots = Math.ceil(built.combat.strength / weapon.baseDamage) - 1;
    Array.from({ length: remainingShots * weapon.cooldownFrames }, fire);
    const dead = store.getState().world!;
    expect(dead.entities.some(entity => entity.id === built.id)).toBe(false);
    expect(dead.construction!.stations[0]!.phase.kind).toBe('destroyed');
    expect(dead.actorDeathEvents).toEqual([expect.objectContaining({ actorEntityId: built.id, tick: dead.tick })]);
    expect(dead.lifecycle.systemStanding.find(entry => entry.systemId === 1)?.value).toBe(-3);
    expect(dead.progression?.tallies.journeys).toBe(hit.progression!.tallies.journeys! + 1);
    expect(selectSelectedContactView(store.getState())).toBeNull();
  });

  it('does not draw placement or debit for ordered refusals and accepts exact balances', () => {
    const place = vi.fn();
    const { game, store, view, buy } = setup({ placeStation: place });
    buy();
    const before = store.getState().world!,
      player = selectPlayerEntity(before);
    const poor = parseWorldState({
      ...before,
      entities: before.entities.map(entity =>
        entity.id === player.id
          ? { ...player, inventory: { ...player.inventory, resources: { ...player.inventory.resources, credits: 0 } } }
          : entity
      ),
    });
    const refused = startConstruction(
      poor,
      game,
      store.getState().sessionRevision,
      createStartConstructionIntent(view(), 0, 'Poor', null)!
    );
    expect(selectPlayerEntity(refused).feedback.notice?.code).toBe('construction-insufficient');
    expect(refused.randomState).toBe(before.randomState);
    expect(place).not.toHaveBeenCalled();
  });

  it('keeps funds refusals silent, refuses planet sources and accepts exact build payment', () => {
    const { game, store, view, buy } = setup();
    const source = store.getState().world!,
      player = selectPlayerEntity(source);
    const poor = parseWorldState({
      ...source,
      entities: source.entities.map(entity =>
        entity.id === player.id
          ? { ...player, inventory: { ...player.inventory, resources: { ...player.inventory.resources, credits: 0 } } }
          : entity
      ),
    });
    expect(purchasePlan(poor, game, store.getState().sessionRevision, view().offers[0]!.purchaseIntent)).toBe(poor);
    expect(
      purchasePlan(source, game, store.getState().sessionRevision, {
        ...view().offers[0]!.purchaseIntent,
        stationEntityId: source.entities.find(entity => entity.kind === 'planet')!.id,
      })
    ).toBe(source);
    buy();
    const bought = store.getState().world!,
      captain = selectPlayerEntity(bought);
    const exact = parseWorldState({
      ...bought,
      entities: bought.entities.map(entity =>
        entity.id === captain.id
          ? {
              ...captain,
              inventory: { ...captain.inventory, resources: { ...captain.inventory.resources, credits: 10 } },
            }
          : entity
      ),
    });
    const built = startConstruction(
      exact,
      game,
      store.getState().sessionRevision,
      createStartConstructionIntent(view(), 0, 'Exact', null)!
    );
    expect(selectPlayerEntity(built).inventory.resources.credits).toBe(0);
    expect(built.construction!.stations).toHaveLength(1);
  });

  it('refuses an unclaimed system before the resource gate without a placement draw', () => {
    const place = vi.fn();
    const { game, store, view, buy, jump } = setup({ placeStation: place });
    buy();
    jump(2);
    const source = store.getState().world!,
      player = selectPlayerEntity(source);
    const poor = parseWorldState({
      ...source,
      entities: source.entities.map(entity =>
        entity.id === player.id
          ? { ...player, inventory: { ...player.inventory, resources: { ...player.inventory.resources, credits: 0 } } }
          : entity
      ),
    });
    const refused = startConstruction(
      poor,
      game,
      store.getState().sessionRevision,
      createStartConstructionIntent(view(), 0, 'Unclaimed', null)!
    );
    expect(selectPlayerEntity(refused).feedback.notice?.code).toBe('construction-unclaimed');
    expect(refused.construction!.stations).toHaveLength(0);
    expect(place).not.toHaveBeenCalled();
  });

  it('does not advance construction on local ticks, refused travel or failed completion policy', () => {
    const { game, store, buy, begin, jump } = setup();
    buy();
    begin();
    const construction = store.getState().world!.construction;
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(store.getState().world!.construction).toBe(construction);
    expect(store.getState().travelToSelectedDestination()).toBeNull();
    expect(store.getState().world!.construction).toBe(construction);
    jump(2);
    const brokenGame = createGameModule(game.definition, {
      ...game.rules,
      construction: {
        ...game.rules.construction!,
        completionNotice: () => {
          throw Error('Broken notice policy');
        },
      },
    });
    const brokenStore = createAppStore(brokenGame);
    brokenStore.getState().restoreSaveSnapshot(createSaveSnapshot(store.getState().world!, 'surveyor', game));
    brokenStore.getState().selectDestination({ destinationSystemId: 1 });
    const before = brokenStore.getState().world;
    expect(() => brokenStore.getState().travelToSelectedDestination()).toThrow('Broken notice policy');
    expect(brokenStore.getState().world).toBe(before);
  });

  it('discards overshoot and completes remote records in creation order only once', () => {
    const { game, store, buy, begin } = setup();
    buy();
    begin('One');
    begin('Two');
    const world = store.getState().world!;
    const result = advanceConstruction(world, game, 100);
    expect(result.construction!.stations.map(station => station.phase)).toEqual([
      { kind: 'complete' },
      { kind: 'complete' },
    ]);
    expect(result.notices).toHaveLength(2);
    const repeated = advanceConstruction({ ...world, construction: result.construction! }, game, 100);
    expect(repeated.notices).toEqual([]);
  });
});
