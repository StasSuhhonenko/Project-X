/** Selected local module assembly. No renderer package or mutable store enters
 * this result; concrete configuration stays inside the module factory closure. */
import { z } from 'zod';
import type { SpatialPresentation } from '../rendering/contracts/spatial-presentation';
import type { EntryPresentation } from './entry-presentation';
import type { GameplayPresentation } from './gameplay-presentation';
import type { TerminalPresentation } from './terminal-presentation';

export const DeathSceneHoldSchema = z.number().finite().nonnegative().max(60_000);

export const TravelPresentationOptionsSchema = z
  .object({
    /** Minimum visible departure time. Asset loading may take longer. */
    departureDurationMs: z.number().finite().nonnegative().max(60_000),
    /** Authored actor overlay replaces only the normal player, retaining the world. */
    hidePlayerDuringDeparture: z.boolean().optional(),
  })
  .strict()
  .readonly();
export type TravelPresentationOptions = z.infer<typeof TravelPresentationOptionsSchema>;

export interface GameplayClient {
  readonly GameplayPresentation: GameplayPresentation;
  readonly TerminalPresentation?: TerminalPresentation | undefined;
  readonly spatial: SpatialPresentation;
}

export interface PreparedGameplayClient extends GameplayClient {
  readonly travelOptions: TravelPresentationOptions;
}

/** Entry code is usable without importing a renderer or validating spatial data.
 * The factory retains one prepared gameplay client until page disposal. */
export interface ModuleClient {
  readonly EntryPresentation: EntryPresentation;
  readonly loadGameplay: () => Promise<PreparedGameplayClient>;
  readonly dispose: () => void;
}

/** Cache successful preparation, retry failed preparation, and dispose late
 * completions after page exit. Scene GPU/input ownership stays with App. */
export function createDeferredGameplay(load: () => Promise<GameplayClient>) {
  let pending: Promise<PreparedGameplayClient> | null = null;
  let ready: PreparedGameplayClient | null = null;
  let disposed = false;
  return Object.freeze({
    loadGameplay: (): Promise<PreparedGameplayClient> => {
      if (disposed) return Promise.reject(new Error('The module client has been disposed.'));
      if (pending) return pending;
      pending = Promise.resolve()
        .then(() => {
          if (disposed) throw new Error('The module client has been disposed.');
          return load();
        })
        .then(client => {
          if (disposed) {
            client.spatial.dispose();
            throw new Error('The module client has been disposed.');
          }
          try {
            const travelOptions = TravelPresentationOptionsSchema.parse(
              client.GameplayPresentation.travelPresentation ?? { departureDurationMs: 0 }
            );
            DeathSceneHoldSchema.parse(client.GameplayPresentation.deathHoldDurationMs ?? 0);
            ready = { ...client, travelOptions };
            return ready;
          } catch (error) {
            client.spatial.dispose();
            throw error;
          }
        })
        .catch(error => {
          pending = null;
          throw error;
        });
      return pending;
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      ready?.spatial.dispose();
      ready = null;
    },
  });
}
