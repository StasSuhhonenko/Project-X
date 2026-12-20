import type { AudioCue } from '../../ui/sound-player';
import { SILENT_CUE } from '../../ui/sound-player';
import type { AudioSettings } from './audio-settings';

export interface AudioScope {
  cue(url: string | null): AudioCue;
  preload(urls: readonly string[]): void;
  setMusic(url: string | null): void;
  stopAll(): void;
  dispose(): void;
}

export interface BrowserAudio {
  createScope(): AudioScope;
  soundAwaitsInput(): Promise<boolean>;
  dispose(): void;
}

interface Dependencies {
  readonly createContext?: () => AudioContext;
  readonly fetch?: typeof fetch;
  readonly activationTarget?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | null;
  /** Milliseconds on a monotonic clock; tests replace it. */
  readonly now?: () => number;
}

/** How long after a gesture an effect may be scheduled on a context that is
 * still resuming. Outside this window a suspended context would hold every
 * effect and play them all at once when it next resumes. */
const GESTURE_WINDOW_MS = 1000;

/** How long a new context may stay suspended before the page concludes that
 * the browser is waiting for the player's input. A browser that allows sound
 * starts the context at once or within a few milliseconds; one that blocks it
 * keeps the context suspended indefinitely. */
const AUTOPLAY_DECISION_MS = 500;

/** Browsers unlock audio only on certain gestures. A touch press unlocks on its
 * release (pointerup/touchend), while a mouse press or key unlocks on the way
 * down, so every candidate is watched; resuming a running context is a no-op. */
const ACTIVATION_EVENTS = ['pointerdown', 'pointerup', 'touchend', 'keydown'] as const;

/** One cache and master gain per mounted app; scenes own only their playback. */
export function createBrowserAudio(settings: AudioSettings, dependencies: Dependencies = {}): BrowserAudio {
  const target = dependencies.activationTarget === undefined ? globalThis.document : dependencies.activationTarget;
  const fetchAudio = dependencies.fetch ?? globalThis.fetch;
  const cache = new Map<string, Promise<AudioBuffer | null>>();
  const requests = new Set<AbortController>();
  const scopes = new Set<AudioScope>();
  /** Settles each unanswered sound check; disposal answers them at once. */
  const checks = new Set<() => void>();
  let context: AudioContext | null = null;
  let master: GainNode | null = null;
  let disposed = false;
  let activated = false;
  let lastGestureAt = Number.NEGATIVE_INFINITY;
  const now = dependencies.now ?? (() => globalThis.performance.now());
  let music: { readonly owner: object; readonly url: string; readonly stop: () => void } | null = null;

  const applySettings = () => {
    if (!master) return;
    const state = settings.getSnapshot();
    master.gain.value = state.muted ? 0 : state.volume;
  };
  // No latch on a pending resume: a touch press asks without activation and its
  // promise can stay pending, so the release that does carry activation must be
  // able to ask again. Resuming is idempotent.
  const resume = () => {
    if (!activated || !context || disposed || context.state === 'running') return;
    try {
      void context.resume().catch(() => {});
    } catch {
      /* A refused resume can succeed on a later gesture. */
    }
  };
  const ensureContext = () => {
    if (disposed) return null;
    if (context) return context;
    let candidate: AudioContext | null = null;
    try {
      candidate = dependencies.createContext ? dependencies.createContext() : new AudioContext();
      const gain = candidate.createGain();
      gain.connect(candidate.destination);
      context = candidate;
      master = gain;
      applySettings();
      resume();
      return context;
    } catch {
      try {
        void candidate?.close().catch(() => {});
      } catch {
        /* Continue without a device. */
      }
      return null;
    }
  };
  const activate: EventListener = event => {
    if (!event.isTrusted || disposed) return;
    activated = true;
    lastGestureAt = now();
    // Resume in the gesture's call stack, before click handlers request sound.
    resume();
  };
  ACTIVATION_EVENTS.forEach(type => target?.addEventListener(type, activate, true));
  const unsubscribe = settings.subscribe(applySettings);

  /** One shared result per URL. Decode failures and unsuccessful responses stay
   * cached as silence, so a broken asset is not refetched on every weapon shot;
   * a network rejection is forgotten so a later request can try again. */
  const load = (url: string): Promise<AudioBuffer | null> => {
    if (disposed) return Promise.resolve(null);
    const existing = cache.get(url);
    if (existing) return existing;
    const device = ensureContext();
    if (!device) return Promise.resolve(null);
    const abort = new AbortController();
    requests.add(abort);
    const fetchBytes = async () => {
      try {
        const response = await fetchAudio(url, { signal: abort.signal });
        return response.ok ? await response.arrayBuffer() : null;
      } catch {
        if (cache.get(url) === pending) cache.delete(url);
        return null;
      }
    };
    const pending: Promise<AudioBuffer | null> = Promise.resolve()
      .then(async () => {
        if (disposed) return null;
        const bytes = await fetchBytes();
        if (!bytes || disposed) return null;
        const buffer = await device.decodeAudioData(bytes);
        return disposed ? null : buffer;
      })
      .catch(() => null)
      .finally(() => requests.delete(abort));
    cache.set(url, pending);
    return pending;
  };
  /** Effects need audible output now: a running context, or a gesture that has
   * just asked a suspended one to resume. Otherwise they are dropped. */
  const canStartEffect = () => context?.state === 'running' || (activated && now() - lastGestureAt < GESTURE_WINDOW_MS);

  const stopMusic = () => {
    const prior = music;
    music = null;
    prior?.stop();
  };

  const service: BrowserAudio = {
    // Only a running context counts. An earlier input is not enough: a touch
    // press asks to resume without the browser's permission, and a resume can
    // be refused, so either leaves the context suspended and sound still held.
    soundAwaitsInput: () => {
      const device = ensureContext();
      if (!device || device.state === 'running') return Promise.resolve(false);
      return new Promise<boolean>(resolve => {
        const finish = () => {
          clearTimeout(timer);
          device.removeEventListener('statechange', started);
          checks.delete(finish);
          resolve(!disposed && device.state !== 'running');
        };
        const started = () => {
          if (device.state === 'running') finish();
        };
        const timer = setTimeout(finish, AUTOPLAY_DECISION_MS);
        device.addEventListener('statechange', started);
        checks.add(finish);
      });
    },
    createScope: () => {
      let retired = disposed;
      let generation = 0;
      const cueStops = new Set<() => void>();
      const owner = {};
      const live = () => !retired && !disposed;
      const createPlayback = (url: string, loop: boolean) => {
        let revision = 0;
        const nodes = new Set<AudioBufferSourceNode>();
        const stop = () => {
          revision += 1;
          nodes.forEach(source => {
            source.onended = null;
            try {
              source.stop();
            } catch {
              /* A naturally ended node is already silent. */
            }
            try {
              source.disconnect();
            } catch {
              /* Attempt every remaining node. */
            }
          });
          nodes.clear();
        };
        const play = () => {
          if (!live()) return;
          // Effects that cannot be heard now are dropped, never saved for a later burst.
          ensureContext();
          if (!loop && !canStartEffect()) return;
          const expected = revision;
          const scopeGeneration = generation;
          void load(url).then(buffer => {
            if (!buffer || !live() || revision !== expected || generation !== scopeGeneration || !context || !master)
              return;
            let source: AudioBufferSourceNode | null = null;
            try {
              source = context.createBufferSource();
              source.buffer = buffer;
              source.loop = loop;
              source.connect(master);
              const playing = source;
              source.onended = () => {
                nodes.delete(playing);
                playing.onended = null;
                try {
                  playing.disconnect();
                } catch {
                  /* An ended sound owns no further playback. */
                }
              };
              nodes.add(source);
              // Suspended contexts hold these starts while resume is pending.
              source.start();
            } catch {
              if (!source) return;
              nodes.delete(source);
              source.onended = null;
              try {
                source.disconnect();
              } catch {
                /* Device failure is cosmetic. */
              }
            }
          });
        };
        return { play, stop };
      };
      const stopAll = () => {
        generation += 1;
        cueStops.forEach(stop => stop());
        if (music?.owner === owner) stopMusic();
      };
      const scope: AudioScope = Object.freeze({
        cue: (url: string | null) => {
          if (!url || !live()) return SILENT_CUE;
          const cue = createPlayback(url, false);
          cueStops.add(cue.stop);
          return Object.freeze(cue);
        },
        preload: (urls: readonly string[]) => {
          if (live())
            urls.forEach(url => {
              void load(url);
            });
        },
        setMusic: (url: string | null) => {
          if (!live()) return;
          if (!url) {
            if (music?.owner === owner) stopMusic();
            return;
          }
          if (music?.owner === owner && music.url === url) return;
          stopMusic();
          const playback = createPlayback(url, true);
          music = { owner, url, stop: playback.stop };
          playback.play();
        },
        stopAll,
        dispose: () => {
          if (retired) return;
          stopAll();
          retired = true;
          cueStops.clear();
          scopes.delete(scope);
        },
      });
      if (!disposed) scopes.add(scope);
      return scope;
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      checks.forEach(finish => finish());
      scopes.forEach(scope => scope.dispose());
      scopes.clear();
      stopMusic();
      requests.forEach(request => request.abort());
      requests.clear();
      cache.clear();
      unsubscribe();
      ACTIVATION_EVENTS.forEach(type => target?.removeEventListener(type, activate, true));
      try {
        master?.disconnect();
      } catch {
        /* Closing the context still releases the device. */
      }
      try {
        void context?.close().catch(() => {});
      } catch {
        /* Teardown must finish with an unavailable device. */
      }
      master = null;
      context = null;
    },
  };
  return Object.freeze(service);
}
