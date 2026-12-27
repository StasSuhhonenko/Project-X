import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { PlayerIdentitySchema } from '@engine/simulation/model/player-identity';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import { selectGameHudView } from '@engine/ui/game-hud-view';
import { withPixi } from '../../../tests/fixtures/pixi-definition';
import demo from '../../demo/public/game/module.json';
import { rules as demoRules } from '../../demo/rules';
import { ContactArtwork } from '../features/contact/ui/contact-artwork';
import { createContactReadModel } from '../features/contact/ui/contact-read-model';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { HudArtwork } from '../shell/hud/hud-artwork';
import { hudContent } from '../shell/hud/hud-content';
import { createHudReadModel } from '../shell/hud/hud-read-model';
import { RaceInsignia } from '../shell/insignia/race-insignia';
import { ViewportPresentation } from '../shell/viewport/viewport-presentation';

const game = createGameModule(pack, rules);
describe('saved player race and original insignia', () => {
  it.each([1, 999, null, 'no-identity'] as const)(
    'rejects Earth Officer race tampering (%s) before publication',
    raceId => {
      const store = createAppStore(game);
      store.getState().startGame('earth-officer', {
        captainName: 'Edited captain',
        shipName: 'Edited vessel',
        governmentName: 'Edited government',
      });
      const saved = JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot()));
      const player = saved.world.entities.find((entity: { kind: string }) => entity.kind === 'player-ship');
      player.identity = raceId === 'no-identity' ? null : { ...player.identity, raceId };
      const before = store.getState();
      let publications = 0;
      const unsubscribe = store.subscribe(() => {
        publications += 1;
      });
      expect(() => store.getState().restoreSaveSnapshot(saved)).toThrow('Saved player race');
      expect(store.getState()).toBe(before);
      expect(publications).toBe(0);
      unsubscribe();
    }
  );
  it.each([1, 999])('rejects an invented demo race (%s) before publication', raceId => {
    const store = createAppStore(createGameModule(demo, demoRules));
    store.getState().startGame('surveyor');
    const saved = JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot()));
    saved.world.entities.find((entity: { kind: string }) => entity.kind === 'player-ship').identity.raceId = raceId;
    const before = store.getState();
    let publications = 0;
    const unsubscribe = store.subscribe(() => {
      publications += 1;
    });
    expect(() => store.getState().restoreSaveSnapshot(saved)).toThrow('Saved player race');
    expect(store.getState()).toBe(before);
    expect(publications).toBe(0);
    unsubscribe();
  });
  it('retains the source race of each start, including the Gul and acceptance variants', () => {
    const expected: Record<string, number> = {
      'earth-officer': 2,
      'vulcan-explorer': 6,
      'neutral-entry': 1,
      'neutral-humanoid': 1,
      'klingon-warrior': 3,
      'ferengi-merchant': 4,
      'romulan-soldier': 5,
      'cardassian-minion': 7,
      'cardassian-gul': 1,
      'dominion-soldier': 1,
      borg: 8,
      'c2c-vulcan-acceptance': 6,
    };
    expect(Object.fromEntries(game.definition.starts.map(start => [start.id, start.player.identity?.raceId]))).toEqual(
      expected
    );
    const store = createAppStore(game);
    store
      .getState()
      .startGame('cardassian-gul', { captainName: 'Kell', shipName: 'Aster', governmentName: 'New Dominion' });
    expect(selectPlayerEntity(store.getState().world!).identity?.raceId).toBe(1);
    const saved = JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot()));
    const restored = createAppStore(game);
    restored.getState().restoreSaveSnapshot(saved);
    expect(selectPlayerEntity(restored.getState().world!).identity?.raceId).toBe(1);
    const prior = restored.getState();
    expect(() => restored.getState().restoreSaveSnapshot({ ...saved, saveSchemaVersion: 27 })).toThrow();
    expect(restored.getState()).toBe(prior);
  });
  it('validates required positive race identities and renders no insignia for null', () => {
    const names = { captainName: '', shipName: '', governmentName: '' };
    [undefined, 0, -1, 1.5, '2'].forEach(raceId =>
      expect(PlayerIdentitySchema.safeParse({ ...names, raceId }).success).toBe(false)
    );
    expect(PlayerIdentitySchema.safeParse({ ...names, raceId: null }).success).toBe(true);
    expect(
      renderToStaticMarkup(
        <svg>
          <RaceInsignia raceId={null} />
        </svg>
      )
    ).not.toContain('<image');
    expect(
      renderToStaticMarkup(
        <svg>
          <RaceInsignia raceId={2} />
        </svg>
      )
    ).toContain('/game/assets/ui/race/race-2.png');
    expect(
      createGameModule(demo, demoRules).definition.starts.every(start => start.player.identity?.raceId === null)
    ).toBe(true);
  });
  it('projects the hailed ship race and leaves planets, stations and fleet ships empty', () => {
    const base = { id: 'entity-2', systemId: 1, relativeX: 0, relativeY: 0 };
    const ship = {
      ...base,
      kind: 'npc-ship' as const,
      definitionId: 7,
      displayName: 'Visitor',
      raceId: 3,
      alert: 'peaceful' as const,
      targetsPlayer: false,
    };
    expect(createContactReadModel(ship, game.definition).raceId).toBe(3);
    expect(createContactReadModel({ ...ship, raceId: null }, game.definition).raceId).toBeNull();
    expect(
      createContactReadModel({ ...base, kind: 'planet', strength: null, populationBillions: null }, game.definition)
        .raceId
    ).toBeNull();
    expect(
      createContactReadModel(
        { ...base, kind: 'station', definitionId: 70, stationId: 'earth-stardock-alpha' },
        game.definition
      ).raceId
    ).toBeNull();
  });
  it('paints the recovered placements and keeps the minimap insignia below its markers', () => {
    const store = createAppStore(game);
    store.getState().startGame('earth-officer');
    const hud = selectGameHudView(store.getState())!;
    const main = (raceId: number | null) =>
      renderToStaticMarkup(
        <HudArtwork
          raceId={raceId}
          plane={hudContent.planes.find(plane => plane.id === 'UI-09')!}
          drawnParentY={282}
          hud={hud}
          model={createHudReadModel(hud, game.definition)}
          texts={{}}
          controller={{ rollOut: () => false, activate: () => false, hint: () => {} }}
          onActivate={() => {}}
        />
      );
    expect(main(2)).toContain('translate(173.55 349)');
    expect(main(2)).toContain('data-race-insignia="2"');
    expect(main(null)).not.toContain('data-race-insignia');
    const minimap = (raceId: number | null) =>
      renderToStaticMarkup(<ViewportPresentation hud={hud} raceId={raceId} definition={withPixi(game.definition)} />);
    const map = minimap(2);
    expect(map).toContain('opacity="0.25"');
    expect(map).toContain('translate(543.8 405.8) scale(1.9384613037109375)');
    expect(map.indexOf('data-race-insignia')).toBeLessThan(map.indexOf('aria-label="Your ship"'));
    expect(minimap(null)).not.toContain('data-race-insignia');
    const contact = {
      id: 'visitor',
      systemId: 1,
      relativeX: 0,
      relativeY: 0,
      kind: 'npc-ship' as const,
      definitionId: 7,
      displayName: null,
      alert: 'peaceful' as const,
      targetsPlayer: false,
      raceId: 3,
    };
    const hail = renderToStaticMarkup(
      <ContactArtwork
        model={createContactReadModel(contact, game.definition)}
        scale={100}
        offer={null}
        repair={{ repairing: false, hull: 1, shields: 1, cost: null, resourceId: null }}
        exitRef={null}
        onClose={() => {}}
        onPurchaseHint={() => {}}
        onBeginRepair={() => {}}
        onPurchaseCargo={() => {}}
        shipOffers={[]}
        onPreviewShip={() => {}}
      />
    );
    expect(hail).toContain('translate(158.85 90.85)');
    expect(hail).toContain('data-race-insignia="3"');
  });
});
