/** Explicit test-only encounter authoring for capability regressions. Ordinary
 * starts still have no invented encounter. Giving this fixture an authored
 * starting NPC lets the same strict lifecycle save validation apply everywhere.
 */
import { createGameModule, type GameModule } from '@engine/content/game-module';
import type { SaveSnapshot } from '@engine/persistence/save-snapshot';
import type { NpcShipEntity, WorldState } from '@engine/simulation/model/world-state';
import { withoutVisitTraffic } from './isolated-traffic';

interface EncounterSession {
  getState(): {
    readonly world: WorldState | null;
    startGame(startId: string): void;
    captureSaveSnapshot(): SaveSnapshot;
    restoreSaveSnapshot(input: unknown): void;
  };
}

export function createAuthoredEncounter<T extends EncounterSession>(
  game: GameModule,
  startId: string,
  createStore: (game: GameModule) => T,
  options: Readonly<{ condition?: NpcShipEntity['condition']; stockTons?: number; visitTraffic?: boolean }> = {}
) {
  const authored = createGameModule(
    {
      ...game.definition,
      starts: game.definition.starts.map(start =>
        start.id !== startId
          ? start
          : {
              ...start,
              npcSpawn: {
                shipDefinitionId: 7,
                governmentId: 12,
                encounterId: 'earth-runabout',
                seed: 7,
                ...(options.stockTons === undefined
                  ? {}
                  : {
                      tradeOffer: {
                        goodsId: 'medical-supplies',
                        label: 'Medical Supplies',
                        stockTons: options.stockTons,
                        pricePerTon: 3,
                        currencyId: 'latinum',
                      },
                    }),
              },
            }
      ),
    },
    options.visitTraffic === false ? withoutVisitTraffic(game.rules) : game.rules
  );
  const store = createStore(authored);
  store.getState().startGame(startId);
  const snapshot = store.getState().captureSaveSnapshot();
  const npc = snapshot.world.entities.find(entity => entity.kind === 'npc-ship')!;
  const targetId = npc.id;
  store.getState().restoreSaveSnapshot({
    ...snapshot,
    world: {
      ...snapshot.world,
      selectedTargetEntityId: targetId,
      entities: snapshot.world.entities.map(entity =>
        entity.id !== targetId
          ? entity
          : {
              ...npc,
              ...(options.condition ? { condition: options.condition } : {}),
              location: { ...npc.location, position: { x: 20, y: 0 } },
              navigation: { targetEntityId: snapshot.world.playerEntityId, targetOffset: { x: 0, y: 0 } },
            }
      ),
    },
  });
  return { game: authored, store, targetId };
}
