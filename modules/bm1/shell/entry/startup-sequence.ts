/** Page-local presentation state. Time is milliseconds, never simulation time. */
import { createStore } from 'zustand/vanilla';
import { startupContent as source } from './startup-content';

/** `launch` is a browser addition between the preloader and the intro. Many
 * browsers keep sound off until the player clicks or presses a key, and the
 * intro music must start with the intro text, so the page waits for that input
 * when, and only when, the browser needs it. */
type Phase = 'preloader' | 'launch' | 'intro' | 'title' | 'loading' | 'menu-fade' | 'menu';
export interface StartupView {
  readonly phase: Phase;
  readonly elapsedMs: number;
  readonly progress: number;
  readonly failed: boolean;
}
export interface StartupDependencies {
  readonly now: () => number;
  readonly prepare: (progress: (fraction: number) => void, signal: AbortSignal) => Promise<unknown>;
  /** Source Page 3:80861 attaches the arrow just before the frame-60 reset.
   * The cursor owner connects here; the sequence never changes pointer state. */
  readonly onSourceCursorAttach?: () => void;
  /** Reset stops the previous scene's sounds before loading can finish inline. */
  readonly onReset?: () => void;
  /** Whether the browser holds sound until the player's first input. Asked
   * once, when the entry artwork is ready. Absent means sound never waits. */
  readonly soundAwaitsInput?: () => Promise<boolean>;
}

export function createStartupSequence(
  dependencies: StartupDependencies,
  initialPhase: 'preloader' | 'loading' = 'preloader'
) {
  const store = createStore<StartupView>(() => ({ phase: initialPhase, elapsedMs: 0, progress: 0, failed: false }));
  const preparationLifetime = new AbortController();
  let began = dependencies.now();
  let preparation: 'idle' | 'pending' | 'ready' | 'failed' = 'idle';
  let artworkLoaded = false;
  // The intro waits for both the artwork and the browser's sound decision.
  let sound: 'unknown' | 'checking' | 'free' | 'awaits-input' = 'unknown';
  let disposed = false;
  const update = (patch: Partial<StartupView>) => {
    if (disposed) return;
    store.setState(patch);
  };
  const enter = (phase: Phase) => {
    began = dependencies.now();
    update({ phase, elapsedMs: 0 });
  };
  const revealWhenReady = () => {
    if (store.getState().phase !== 'loading') return;
    if (preparation === 'ready') enter('menu-fade');
  };
  const prepare = () => {
    if (preparation !== 'idle' || disposed) return;
    preparation = 'pending';
    update({ failed: false, progress: 0 });
    Promise.resolve()
      .then(() => {
        if (disposed) return;
        return dependencies.prepare(fraction => {
          if (disposed || preparation !== 'pending' || !Number.isFinite(fraction)) return;
          update({ progress: Math.max(store.getState().progress, Math.min(1, Math.max(0, fraction))) });
        }, preparationLifetime.signal);
      })
      .then(
        () => {
          if (disposed) return;
          preparation = 'ready';
          update({ progress: 1, failed: false });
          revealWhenReady();
        },
        () => {
          if (disposed) return;
          preparation = 'failed';
          update({ failed: true });
        }
      );
  };
  const beginIntro = () => {
    if (store.getState().phase !== 'preloader' || !artworkLoaded) return;
    if (sound === 'unknown' || sound === 'checking') return;
    if (sound === 'awaits-input') {
      enter('launch');
      return;
    }
    enter('intro');
    prepare();
  };
  const checkSound = () => {
    if (sound !== 'unknown') return;
    if (!dependencies.soundAwaitsInput) {
      sound = 'free';
      return;
    }
    sound = 'checking';
    dependencies.soundAwaitsInput().then(
      awaits => {
        sound = awaits ? 'awaits-input' : 'free';
        beginIntro();
      },
      // A failed check must not strand the page before the intro.
      () => {
        sound = 'free';
        beginIntro();
      }
    );
  };
  const reset = () => {
    dependencies.onReset?.();
    dependencies.onSourceCursorAttach?.();
    enter('loading');
    prepare();
    revealWhenReady();
  };
  return Object.freeze({
    subscribe: (listener: () => void) => store.subscribe(listener),
    getSnapshot: store.getState,
    artworkReady: () => {
      if (disposed || store.getState().phase !== 'preloader') return;
      artworkLoaded = true;
      checkSound();
      beginIntro();
    },
    /** The player's Engage click, or Enter or Space anywhere on the launch
     * screen, which also lets the browser play sound. Other keys are ignored.
     * Returns whether it started the intro. */
    launch: (key?: string) => {
      if (store.getState().phase !== 'launch' || disposed) return false;
      if (key !== undefined && key !== ' ' && key !== 'Enter') return false;
      enter('intro');
      prepare();
      return true;
    },
    advance: () => {
      if (disposed) return;
      const { phase } = store.getState();
      const elapsedMs = Math.max(0, dependencies.now() - began);
      const frames = (elapsedMs * source.fps) / 1000;
      if (phase === 'intro' && source.introStartY - frames < source.introExitY) {
        enter('title');
        return;
      }
      if (phase === 'title' && frames >= source.resetFrame - source.titleStartFrame) {
        reset();
        return;
      }
      if (phase === 'menu-fade' && frames >= source.menuFadeFrames) {
        enter('menu');
        return;
      }
      if (phase === 'launch' || phase === 'loading' || phase === 'menu') return;
      update({ elapsedMs });
    },
    skip: (key?: string) => {
      if (store.getState().phase !== 'intro' || disposed) return false;
      if (key !== undefined && key !== ' ' && key !== 'Enter') return false;
      enter('title');
      return true;
    },
    /** The main menu's hidden title button: play the intro again from its
     * start, as the reference player does. Game data is already prepared, so
     * the intro and title then lead straight back to the menu. Sound is
     * already allowed by then, so no launch screen is needed. Returns whether
     * the intro restarted; it can only restart from the settled menu. */
    restartIntro: () => {
      if (store.getState().phase !== 'menu' || disposed) return false;
      enter('intro');
      return true;
    },
    returnToMenu: () => {
      if (disposed) return;
      reset();
    },
    retry: () => {
      if (preparation !== 'failed') return;
      preparation = 'idle';
      prepare();
    },
    dispose: () => {
      disposed = true;
      preparationLifetime.abort();
    },
  });
}
export type StartupSequence = ReturnType<typeof createStartupSequence>;

/** Interpolate authored key poses at the display rate. The held frame starts
 * and alpha values come from the source; blank slideshow intervals stay black. */
export function selectStartupView(view: StartupView) {
  const frames = (view.elapsedMs * source.fps) / 1000;
  const slideFrame = (frames % source.slideshowFrames) + 1;
  const slide = source.slides.find(slide =>
    slide.poses.some(pose => pose.start <= slideFrame && slideFrame < pose.finish + 1)
  );
  const pose = slide?.poses.find(pose => pose.start <= slideFrame && slideFrame < pose.finish + 1);
  const nextPose = slide?.poses.find(next => next.start === (pose?.finish ?? 0) + 1);
  const slideAlpha =
    pose && nextPose
      ? pose.alpha + ((nextPose.alpha - pose.alpha) * (slideFrame - pose.start)) / (nextPose.start - pose.start)
      : (pose?.alpha ?? 0);
  const titleFrame = source.titleStartFrame + frames;
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  return {
    ...view,
    introY: source.introStartY - frames,
    preloaderSvg: source.preloaderSvg[Math.floor(frames) % source.preloaderSvg.length]!,
    slide: slide?.asset,
    slideAlpha,
    titles: source.titles.map(title => {
      const pose = title.poses.find(pose => pose.start <= titleFrame && titleFrame < pose.finish + 1);
      const next = title.poses.find(next => next.start === (pose?.finish ?? 0) + 1);
      if (!pose) return { asset: title.asset, alpha: 0, x: 0 };
      const fraction = next ? clamp((titleFrame - pose.start) / (next.start - pose.start)) : 0;
      return {
        asset: title.asset,
        alpha: pose.alpha + ((next?.alpha ?? pose.alpha) - pose.alpha) * fraction,
        x: pose.x + ((next?.x ?? pose.x) - pose.x) * fraction,
      };
    }),
    menuAlpha: view.phase === 'menu' ? 1 : clamp(frames / source.menuFadeFrames),
    loading: source.labels[Math.min(source.labels.length - 1, Math.floor(view.progress * source.labels.length))]!,
  };
}
