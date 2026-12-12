import { createStore } from 'zustand/vanilla';
import type { SaveSlotStorage } from '@engine/platform/browser/indexeddb-save-slot';
import { toggleCruise } from '../features/flight/flight';
import { interact } from '../features/interaction/interaction';
import { captureSave, restoreSave } from '../features/saves/saves';
import { buyMax, sellAll, trade } from '../features/trade/trade';
import { advanceGame, TICK_SECONDS } from '../world/advance-game';
import type { GameContent } from '../world/content-schema';
import { createNewGame, type CommandResult, type GameState } from '../world/game-state';
import type { Position } from '../world/geometry';
import {
  deriveFlightControls,
  RELEASED_INPUT,
  RELEASED_MOVEMENT,
  type HeldInput,
  type InputSource,
  type MovementInput,
} from './input/flight-controls';

export type SessionState = Readonly<{
  game: GameState | null;
  displayedGame: GameState | null;
  selectedId: string | null;
  refusal: string | null;
  mouseSteering: boolean;
  held: HeldInput;
  cursorWorld: Position | null;
  slotStatus: 'checking' | 'empty' | 'ready' | 'unavailable';
  entryMessage: string | null;
  continuing: boolean;
  saveStatus: 'idle' | 'saving' | 'saved' | 'failed';
  saveMessage: string | null;
}>;

type GameActions = Readonly<{
  startNewGame(): void;
  inspectSave(): Promise<void>;
  continueGame(): Promise<void>;
  select(id: string | null): void;
  interact(): void;
  toggleCruise(): void;
  toggleMouseSteering(): void;
  clearSelection(): void;
  setHeld(source: InputSource, input: MovementInput, held: boolean): void;
  /** Release everything one source holds, for example when the window loses focus. */
  releaseHeld(source: InputSource): void;
  setCursorWorld(point: Position | null): void;
  buy(quantity: number | 'max'): void;
  sell(quantity: number | 'all'): void;
  save(): Promise<void>;
  tick(): void;
}>;
type StoreState = SessionState & GameActions;
/**
 * Development builds and tests freeze every published game so an accidental
 * write through a shared reference fails loudly instead of corrupting state.
 * Production skips the walk; the state is read-only by type there.
 */
function published(game: GameState): GameState {
  if (!import.meta.env.DEV) return game;
  const freeze = (value: unknown): void => {
    if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return;
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  };
  freeze(game);
  return game;
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : 'The save slot is unavailable.';

export function createGameStore(content: GameContent, slot: SaveSlotStorage) {
  let displayTicks = 0;
  let refusalSeconds = 0;
  // A new session invalidates asynchronous reads from the old entry screen.
  let session = 0;
  // Only successful commands change progress while docked. Clock ticks do not
  // invalidate the confirmation for a snapshot that is still being written.
  let commandRevision = 0;
  // Writes run one after another, even across sessions, so an older write can
  // never finish after a newer one and leave stale data in the slot.
  let pendingWrite: Promise<void> = Promise.resolve();
  const store = createStore<StoreState>((set, get) => {
    const publish = (result: CommandResult): void => {
      if (!result.ok) {
        refusalSeconds = 4;
        set({ refusal: result.message, displayedGame: get().game });
        return;
      }
      refusalSeconds = 0;
      const saving = get().saveStatus === 'saving';
      commandRevision += 1;
      const game = published(result.state);
      set({
        game,
        displayedGame: game,
        refusal: null,
        saveStatus: saving ? 'saving' : 'idle',
        saveMessage: saving ? get().saveMessage : null,
      });
    };
    const beginSession = (initial: GameState): void => {
      const game = published(initial);
      session += 1;
      displayTicks = 0;
      refusalSeconds = 0;
      set({
        game,
        displayedGame: game,
        selectedId: null,
        refusal: null,
        mouseSteering: false,
        held: RELEASED_INPUT,
        cursorWorld: null,
        continuing: false,
        entryMessage: null,
        saveStatus: 'idle',
        saveMessage: null,
      });
    };
    const run = (command: (game: GameState) => CommandResult): void => {
      const game = get().game;
      if (game) publish(command(game));
    };
    return {
      game: null,
      displayedGame: null,
      selectedId: null,
      refusal: null,
      mouseSteering: false,
      held: RELEASED_INPUT,
      cursorWorld: null,
      slotStatus: 'checking',
      entryMessage: null,
      continuing: false,
      saveStatus: 'idle',
      saveMessage: null,
      startNewGame: () => beginSession(createNewGame(content)),
      inspectSave: async () => {
        const requestSession = session;
        try {
          const json = await slot.read();
          if (requestSession !== session) return;
          if (json === null) {
            set({ slotStatus: 'empty', entryMessage: 'No saved game yet.' });
            return;
          }
          restoreSave(JSON.parse(json), content);
          set({ slotStatus: 'ready', entryMessage: null });
        } catch (error) {
          if (requestSession === session)
            set({ slotStatus: 'unavailable', entryMessage: `Could not read saved game: ${errorMessage(error)}` });
        }
      },
      continueGame: async () => {
        if (get().continuing || get().game) return;
        const requestSession = session;
        set({ continuing: true, entryMessage: null });
        try {
          const json = await slot.read();
          if (requestSession !== session) return;
          if (json === null) {
            set({ slotStatus: 'empty', continuing: false, entryMessage: 'No saved game yet.' });
            return;
          }
          beginSession(restoreSave(JSON.parse(json), content));
        } catch (error) {
          if (requestSession === session)
            set({
              continuing: false,
              slotStatus: 'unavailable',
              entryMessage: `Could not continue: ${errorMessage(error)}`,
            });
        }
      },
      select: selectedId => set({ selectedId, displayedGame: get().game }),
      clearSelection: () => set({ selectedId: null, displayedGame: get().game }),
      interact: () => run(game => interact(game, get().selectedId, content)),
      toggleCruise: () => run(toggleCruise),
      toggleMouseSteering: () => set({ mouseSteering: !get().mouseSteering, displayedGame: get().game }),
      setHeld: (source, input, held) => {
        const current = get().held;
        if (current[source][input] === held) return;
        set({ held: { ...current, [source]: { ...current[source], [input]: held } } });
      },
      releaseHeld: source => {
        if (get().held[source] === RELEASED_MOVEMENT) return;
        set({ held: { ...get().held, [source]: RELEASED_MOVEMENT } });
      },
      setCursorWorld: cursorWorld => set({ cursorWorld }),
      buy: quantity =>
        run(game => (quantity === 'max' ? buyMax(game, content) : trade(game, 'buy', quantity, content))),
      sell: quantity =>
        run(game => (quantity === 'all' ? sellAll(game, content) : trade(game, 'sell', quantity, content))),
      save: async () => {
        const current = get();
        if (current.saveStatus === 'saving') return;
        if (!current.game || current.game.travel.mode !== 'docked') {
          set({ saveStatus: 'failed', saveMessage: 'Dock at a trading station to save.' });
          return;
        }
        const requestSession = session;
        const savedRevision = commandRevision;
        set({ saveStatus: 'saving', saveMessage: 'Saving…' });
        try {
          const json = JSON.stringify(captureSave(current.game, content));
          const write = pendingWrite.then(() => slot.write(json));
          pendingWrite = write.catch(() => undefined);
          await write;
          if (requestSession !== session) return;
          const currentSave = savedRevision === commandRevision;
          set({
            saveStatus: currentSave ? 'saved' : 'idle',
            saveMessage: currentSave ? 'Game saved.' : 'Earlier progress saved. You have unsaved changes.',
            slotStatus: 'ready',
          });
        } catch (error) {
          if (requestSession === session)
            set({ saveStatus: 'failed', saveMessage: `Could not save: ${errorMessage(error)}` });
        }
      },
      tick: () => {
        const current = get();
        if (!current.game) return;
        const game = published(
          advanceGame(
            current.game,
            deriveFlightControls(current.game, current.held, current.mouseSteering, current.cursorWorld),
            content
          )
        );
        displayTicks = (displayTicks + 1) % 6;
        refusalSeconds = Math.max(0, refusalSeconds - TICK_SECONDS);
        const changedSystem = game.systemId !== current.game.systemId;
        const changedMode = game.travel.mode !== current.game.travel.mode;
        set({
          game,
          ...(displayTicks === 0 || changedSystem || changedMode ? { displayedGame: game } : {}),
          ...(changedSystem ? { selectedId: null, cursorWorld: null } : {}),
          ...(current.refusal && refusalSeconds <= 1e-9 ? { refusal: null } : {}),
        });
      },
    };
  });
  // Consumers can subscribe and read, but only named actions can publish state.
  return { getState: store.getState, subscribe: store.subscribe, getInitialState: store.getInitialState };
}

export type GameStore = ReturnType<typeof createGameStore>;
