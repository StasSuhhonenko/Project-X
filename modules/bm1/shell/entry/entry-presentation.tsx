/** BM1's bounded entry presentation. The host owns validated world commits and
 * browser saves; this component owns only route/selection and authored ink.
 * Source-only mechanics remain visibly unavailable until their owning commands
 * exist. SVG planes are reviewed local assets, not interpreted recovery data. */
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { EntryPresentationProps } from '@engine/ui/entry-presentation';
import type { SoundId } from '../../features/audio/sound-content';
import { useArtwork } from '../artwork/use-artwork';
import { SourceControl } from '../source-control';
import { EditableSourceInput, hasUnsupportedSourceGlyph } from './editable-source-input';
import { createEditableStartController, editableStartFields, type EditableStartDraft } from './editable-start';
import { entryAsset, entryContent, entryTitleControl, type EntryControl } from './entry-content';
import { createEntryController, entryStartRequest } from './entry-controller';
import { entryArtworkAssets, entryScene } from './entry-scenes';
import { InstructionsScreen } from './instructions-screen';
import { SavedGamesScreen, savedGamesUseBrowserText } from './saved-games-screen';
import { startupArtworkAssets } from './startup-content';
import { StartupPresentation } from './startup-presentation';
import { createStartupSequence, selectStartupView, type StartupDependencies } from './startup-sequence';
import '../audio-settings.css';
import './entry.css';
import {
  createSessionActivationAudio,
  type SessionActivationAudio,
} from '../../features/audio/session-activation-audio';
import { observeStartupAudio } from '../../features/audio/startup-audio';
import { createOptionsController, type Option, type OptionsController } from '../options/options-controller';
import { selectOptionsView } from '../options/options-view';

const menuRoutes = { menu1: 'start', menu2: 'instructions', menu3: 'saved', menu4: 'options' } as const;
const menuLabels = { menu1: 'New Game', menu2: 'Instructions', menu3: 'Play Saved', menu4: 'Options' } as const;

/** Computed once: the module client holds the same set for the page lifetime. */
const preparedEntryAssets = [...entryArtworkAssets(), ...startupArtworkAssets];

export function EntryPresentation({
  definition,
  sound,
  revealed = true,
  worldPublicationSource,
  onStart,
  saveTools,
  saveSlots,
  audioTools,
  onPrepared,
  prepareGameplay,
  replayIntro = true,
  onSourceCursorAttach,
  options: suppliedOptions,
  activationAudio: suppliedActivationAudio,
}: EntryPresentationProps & {
  readonly prepareGameplay?: StartupDependencies['prepare'];
  readonly replayIntro?: boolean;
  readonly onSourceCursorAttach?: () => void;
  readonly options?: OptionsController;
  readonly activationAudio?: SessionActivationAudio;
}) {
  const playEntryCue = useCallback(
    (id: SoundId) => {
      if (revealed) sound.cue(id).play();
    },
    [sound, revealed]
  );
  const activationAudio = useMemo(
    () => suppliedActivationAudio ?? createSessionActivationAudio(),
    [suppliedActivationAudio]
  );
  useEffect(
    () => (worldPublicationSource ? activationAudio.observe(worldPublicationSource, sound) : undefined),
    [activationAudio, worldPublicationSource, sound]
  );
  const options = useMemo(() => suppliedOptions ?? createOptionsController(), [suppliedOptions]);
  const optionsState = useSyncExternalStore(options.subscribe, options.getSnapshot);
  const optionsView = selectOptionsView(optionsState);
  const soundRef = useRef(sound);
  soundRef.current = sound;
  const lifetime = useMemo(
    () => ({
      sequence: createStartupSequence(
        {
          now: () => performance.now(),
          prepare: prepareGameplay ?? (() => Promise.resolve()),
          // Read through a ref: a new sound handle must not rebuild the sequence
          // and replay the intro.
          onReset: () => soundRef.current.stopAll(),
          soundAwaitsInput: () => soundRef.current.soundAwaitsInput(),
          ...(onSourceCursorAttach ? { onSourceCursorAttach } : {}),
        },
        replayIntro ? 'preloader' : 'loading'
      ),
      mounted: false,
      started: false,
    }),
    [prepareGameplay, onSourceCursorAttach, replayIntro]
  );
  const { sequence } = lifetime;
  useEffect(() => (revealed ? observeStartupAudio(sequence, sound) : undefined), [sequence, sound, revealed]);
  const startup = useSyncExternalStore(sequence.subscribe, sequence.getSnapshot);
  const artwork = useArtwork(preparedEntryAssets);
  const assetStatus = artwork.ready;
  useEffect(() => {
    lifetime.mounted = true;
    if (!lifetime.started) {
      lifetime.started = true;
      if (!replayIntro) sequence.returnToMenu();
    }
    return () => {
      lifetime.mounted = false;
      // StrictMode immediately replays mounted effects. Defer irreversible
      // disposal until that replay can retain the same sequence again.
      queueMicrotask(() => {
        if (!lifetime.mounted) sequence.dispose();
      });
    };
  }, [lifetime, sequence, replayIntro]);
  useEffect(() => {
    if (assetStatus === 'failed') return;
    if (startup.phase === 'launch' || startup.phase === 'menu' || startup.phase === 'loading') return;
    let frame = 0;
    const advance = () => {
      sequence.advance();
      frame = requestAnimationFrame(advance);
    };
    frame = requestAnimationFrame(advance);
    return () => cancelAnimationFrame(frame);
  }, [sequence, startup.phase, assetStatus]);
  // Enter or Space anywhere starts from the launch screen and skips the intro.
  // Held-key repeats are ignored, so the press that starts the intro cannot
  // also skip it.
  useEffect(() => {
    if (startup.phase !== 'intro' && startup.phase !== 'launch') return;
    const press = startup.phase === 'launch' ? sequence.launch : sequence.skip;
    const keydown = (event: KeyboardEvent) => {
      if (event.repeat) return;
      if (press(event.key)) event.preventDefault();
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [sequence, startup.phase]);
  const controller = useMemo(createEntryController, []);
  const view = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const drafts = useMemo(createEditableStartController, []);
  const draft = useSyncExternalStore(drafts.subscribe, drafts.getSnapshot);
  // All entry planes are retained for the page. Return still passes through the
  // source reset and loading route, without repeating completed preparation.
  const { plane, file } = entryScene(view);
  const reported = useRef(false);
  useEffect(() => {
    if (assetStatus !== 'ready') return;
    sequence.artworkReady();
    if (reported.current) return;
    reported.current = true;
    onPrepared?.();
  }, [assetStatus, onPrepared, sequence]);

  // A refused Engage message belongs to the preview it answered, and leaving
  // that preview abandons a slot claim still in progress, so the abandoned
  // ship never launches.
  const abandonStart = saveSlots?.abandonStart;
  useEffect(() => abandonStart?.(), [abandonStart, view.route, view.selection]);
  // Each visit to Play Saved shows the slots as they are stored now.
  const refreshSlots = saveSlots?.refresh;
  const onSavedRoute = view.route === 'saved';
  useEffect(() => {
    if (onSavedRoute) refreshSlots?.();
  }, [onSavedRoute, refreshSlots]);

  const returnToMenu = () => {
    const throughReset = view.route === 'options';
    controller.return();
    if (!throughReset) return;
    drafts.reset();
    sequence.returnToMenu();
  };

  const action = (
    control: EntryControl
  ): {
    label: string;
    activate?: (release: { readonly shiftKey: boolean }) => void;
    disabled?: boolean;
    selected?: boolean;
  } => {
    if (view.route === 'menu') {
      const name = Object.keys(menuRoutes).find(name => name === control.name) as keyof typeof menuRoutes | undefined;
      if (!name) throw new Error('Unrecognized reviewed main menu control');
      return {
        label: menuLabels[name],
        activate: () => {
          playEntryCue('comp1');
          controller.open(menuRoutes[name]);
        },
      };
    }
    if ([2766, 7973, 12398, 21657, 37628].includes(control.scriptOffset))
      return {
        label: 'Return',
        activate: () => {
          if (control.scriptOffset === 21657) playEntryCue('comp1');
          if (control.scriptOffset === 37628) playEntryCue('comp2');
          returnToMenu();
        },
      };
    if (view.route === 'options' && control.scriptOffset === 3069)
      return { label: 'Keys', activate: () => controller.open('keys') };
    if (view.route === 'options') {
      const option = ({ 3738: 'background', 4129: 'cursor', 5525: 'quality' } as const)[
        control.scriptOffset as 3738 | 4129 | 5525
      ];
      if (option) {
        const label = {
          background: 'Background graphics on',
          cursor: 'Show normal cursor',
          quality: 'Medium graphic quality',
        }[option];
        return { label, selected: optionsView[option] === 'X', activate: () => options.toggle(option) };
      }
    }
    if (view.route === 'start' && control.scriptOffset === 21929)
      return {
        label: 'Non-Aligned Humanoid',
        activate: release => {
          controller.selectRelease({ selection: 'neutral', shiftKey: release.shiftKey });
        },
      };
    if (view.route === 'start' && control.scriptOffset === 23310)
      return {
        label: 'Earth Officer',
        activate: release => {
          controller.selectRelease({ selection: 'earth', shiftKey: release.shiftKey });
        },
      };
    if (view.route === 'start' && control.scriptOffset === 34893)
      return {
        label: 'Borg (Shift at release)',
        activate: release => {
          controller.selectRelease({ selection: 'borg', shiftKey: release.shiftKey });
        },
      };
    if (view.route === 'start' && control.scriptOffset === 33627)
      return {
        label: 'Dominion Soldier (Shift at release)',
        activate: release => {
          controller.selectRelease({ selection: 'dominion', shiftKey: release.shiftKey });
        },
      };
    if (view.route === 'start' && control.scriptOffset === 32492)
      return {
        label: 'Cardassian Gul (Shift at release)',
        activate: release => {
          controller.selectRelease({ selection: 'gul', shiftKey: release.shiftKey });
        },
      };
    if (view.route === 'start' && control.scriptOffset === 31255)
      return {
        label: 'Cardassian Minion',
        activate: release => {
          controller.selectRelease({ selection: 'cardassian', shiftKey: release.shiftKey });
        },
      };
    if (view.route === 'start' && control.scriptOffset === 27982)
      return {
        label: 'Romulan Soldier',
        activate: release => {
          controller.selectRelease({ selection: 'romulan', shiftKey: release.shiftKey });
        },
      };
    if (view.route === 'start' && control.scriptOffset === 26585)
      return {
        label: 'Ferengi Merchant',
        activate: release => {
          controller.selectRelease({ selection: 'ferengi', shiftKey: release.shiftKey });
        },
      };
    if (view.route === 'start' && control.scriptOffset === 25043)
      return {
        label: 'Klingon Warrior',
        activate: release => {
          controller.selectRelease({ selection: 'klingon', shiftKey: release.shiftKey });
        },
      };
    if (view.route === 'start' && control.scriptOffset === 29457)
      return {
        label: 'Vulcan Explorer',
        activate: release => {
          controller.selectRelease({ selection: 'vulcan', shiftKey: release.shiftKey });
        },
      };
    if (view.route === 'start' && control.scriptOffset === 20239)
      return {
        label: 'Select',
        activate: () => {
          drafts.preview(view.selection);
          controller.preview();
          playEntryCue('comp3');
        },
      };
    if (view.route === 'preview' && control.scriptOffset === 36965) {
      const startId = entryStartRequest(view.selection, definition.starts);
      const available = startId !== null;
      return {
        label: 'Engage',
        disabled: !available,
        activate: () => {
          if (available) activationAudio.start(sound, () => onStart(startId, drafts.identity()));
        },
      };
    }
    const start = entryContent.starts.find(start => start.sourceOffset === control.scriptOffset);
    const sourceLabels: Readonly<Record<number, string>> = {
      3738: 'Background',
      4129: 'Cursor',
      4625: 'Load plug-ins',
      5525: 'Graphic quality',
    };
    return { label: start?.label ?? sourceLabels[control.scriptOffset] ?? 'Unavailable control', disabled: true };
  };
  return (
    <main className="bm1-entry" aria-label="Broken Mirror entry">
      <div
        className="bm1-stage-frame"
        data-entry-route={startup.phase === 'menu' ? view.route : undefined}
        data-entry-selection={view.selection}
        data-startup-phase={startup.phase}
        aria-busy={
          assetStatus !== 'failed' && !startup.failed && (assetStatus === 'loading' || startup.phase === 'loading')
        }
        inert={startup.phase === 'menu-fade'}
      >
        {assetStatus === 'ready' && (startup.phase === 'menu' || startup.phase === 'menu-fade') && (
          <svg
            key={`${view.route}:${view.selection}`}
            className="bm1-stage"
            viewBox="0 0 600 450"
            width="600"
            height="450"
            aria-label={`${view.route} screen`}
            style={{ opacity: selectStartupView(startup).menuAlpha }}
          >
            <image href={entryAsset(file)} width="600" height="450" className="bm1-source-ink" />
            {view.route === 'options' &&
              (['background', 'cursor', 'quality'] as const).map(
                (option: Option) =>
                  optionsView[option] === 'X' && (
                    <image
                      key={option}
                      data-option-glyph={option}
                      href={entryAsset(entryContent.options[option].file)}
                      width="600"
                      height="450"
                      className="bm1-source-ink"
                    />
                  )
              )}
            {startup.phase === 'menu' &&
              plane &&
              view.route !== 'saved' &&
              [...plane.controls]
                .sort((a, b) => a.depth - b.depth)
                .map(control => {
                  const target = action(control);
                  return (
                    <SourceControl
                      key={control.scriptOffset}
                      control={control}
                      label={target.label}
                      {...(target.activate
                        ? {
                            onActivate: release => {
                              target.activate?.(release);
                              if ([21929, 23310, 25043, 26585, 27982, 29457, 31255].includes(control.scriptOffset))
                                playEntryCue('comp2');
                            },
                          }
                        : {})}
                      disabled={target.disabled ?? false}
                      {...(target.selected !== undefined ? { selected: target.selected } : {})}
                    />
                  );
                })}
            {/* Rendered after the four menu controls so it is the fifth Tab
                stop, as in the reference player, but its hit area ignores the
                pointer: a click there still reaches Play Saved beneath. */}
            {startup.phase === 'menu' && view.route === 'menu' && (
              <g className="bm1-keyboard-only-control">
                <SourceControl
                  control={entryTitleControl}
                  label="Broken Mirror title: replay the introduction"
                  onActivate={() => {
                    sequence.restartIntro();
                  }}
                />
              </g>
            )}
            {view.route === 'preview' &&
              editableStartFields.map(field => {
                const key = (
                  {
                    resources: 'resources',
                    myname: 'captainName',
                    myshipname: 'shipName',
                    mygovtname: 'governmentName',
                  } as const
                )[field.variable as 'resources' | 'myname' | 'myshipname' | 'mygovtname'];
                const labels: Record<keyof EditableStartDraft, string> = {
                  resources: 'Resources',
                  captainName: 'Captain name',
                  shipName: 'Ship name',
                  governmentName: 'Government name',
                };
                return (
                  <EditableSourceInput
                    key={field.offset}
                    field={field}
                    value={draft[key]}
                    label={labels[key]}
                    onChange={value => {
                      drafts.edit(key, value);
                    }}
                  />
                );
              })}
            {startup.phase === 'menu' && view.route === 'saved' && plane && (
              <SavedGamesScreen
                controls={plane.controls}
                slots={saveSlots}
                onPlay={() => activationAudio.start(sound, () => saveSlots?.play())}
                onReturn={returnToMenu}
              />
            )}
            {startup.phase === 'menu' && view.route === 'instructions' && (
              <InstructionsScreen
                page={view.instructionsPage}
                onTurn={controller.turnInstructions}
                onMainMenu={() => {
                  // Every source Main Menu button plays comp1; Next and Previous are silent.
                  playEntryCue('comp1');
                  controller.return();
                }}
              />
            )}
          </svg>
        )}
        {assetStatus !== 'failed' && (startup.phase !== 'preloader' || assetStatus === 'loading') && (
          <StartupPresentation sequence={sequence} />
        )}
        {assetStatus === 'failed' && (
          <div className="bm1-asset-notice" role="alert">
            Menu artwork could not be loaded. <button onClick={artwork.retry}>Retry</button>
          </div>
        )}
        {startup.phase === 'loading' && startup.failed && (
          <div className="bm1-asset-notice" role="alert">
            Game data could not be prepared. <button onClick={sequence.retry}>Retry</button>
          </div>
        )}
      </div>
      {view.route === 'options' && (
        <section className="bm1-browser-saves bm1-audio-settings" aria-label="Browser sound">
          {audioTools}
        </section>
      )}
      {view.route === 'options' && (
        <p className="bm1-entry-note">
          Plug-ins are unavailable. Graphic quality records the original setting; browser rendering uses the same
          quality. Keys shows the original reference controls.
        </p>
      )}
      {view.route === 'keys' && (
        <p className="bm1-entry-note">Reference controls. Key rebinding is not available in this build.</p>
      )}
      {view.route === 'start' && (
        <p className="bm1-entry-note">
          Non-Aligned Humanoid, Earth Officer, Klingon Warrior, Ferengi Merchant, Romulan Soldier, Vulcan Explorer and
          Cardassian Minion start with a click. Cardassian Gul, Dominion Soldier and Borg start only if you hold Shift
          while releasing them. Select reviews the current ship before Engage.
        </p>
      )}
      {view.route === 'preview' && (
        <p className="bm1-entry-note">
          Engage starts this ship with the entered names in the first empty game slot. The game is saved there each time
          you arrive in a new system. Editing the resource display does not change your balances.
        </p>
      )}
      {view.route === 'preview' && saveSlots?.view.startRefusal && (
        <p role="alert" className="bm1-entry-note bm1-entry-refusal">
          {saveSlots.view.startRefusal}
        </p>
      )}
      {view.route === 'preview' && Object.values(draft).some(hasUnsupportedSourceGlyph) && (
        <p role="status" className="bm1-entry-note">
          Some entered characters are outside the original embedded font. Those fields use browser text for display;
          their entered values are preserved.
        </p>
      )}
      {view.route === 'saved' && (
        <section className="bm1-browser-saves" aria-label="Browser saves">
          <p>
            Games save automatically on arrival in a new system. Hold Shift and click Delete to erase a slot. Importing
            a file takes the first empty slot.
          </p>
          {savedGamesUseBrowserText(saveSlots) && (
            <p role="status">
              Some names contain characters outside the original embedded font; those captions use browser text.
            </p>
          )}
          {saveTools}
        </section>
      )}
    </main>
  );
}
