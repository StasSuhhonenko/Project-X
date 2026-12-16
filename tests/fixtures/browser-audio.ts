import { vi } from 'vitest';
import { createAudioSettings } from '../../src/platform/browser/audio-settings';
import { createBrowserAudio } from '../../src/platform/browser/browser-audio';

export function createTestAudio() {
  const listeners = new Map<string, EventListener>();
  const target = {
    addEventListener: vi.fn((type: string, listener: EventListenerOrEventListenerObject | null) => {
      listeners.set(type, listener as EventListener);
    }),
    removeEventListener: vi.fn((type: string) => {
      listeners.delete(type);
    }),
  };
  const sources: Array<ReturnType<typeof source>> = [];
  function source() {
    return {
      buffer: null,
      loop: false,
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
      onended: null as null | (() => void),
    };
  }
  const gain = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
  const context = {
    state: 'suspended',
    destination: {},
    createGain: vi.fn(() => gain),
    createBufferSource: vi.fn(() => {
      const node = source();
      sources.push(node);
      return node;
    }),
    resume: vi.fn(async () => {
      context.state = 'running';
    }),
    close: vi.fn(async () => {}),
    decodeAudioData: vi.fn(async (_bytes: ArrayBuffer) => ({ duration: 0.1 }) as AudioBuffer),
  };
  const createContext = vi.fn(() => context as unknown as AudioContext);
  const fetch = vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) }) as Response);
  const settings = createAudioSettings(null);
  const audio = createBrowserAudio(settings, { createContext, fetch, activationTarget: target });
  const gesture = (trusted = true, type = 'pointerdown') => listeners.get(type)?.({ isTrusted: trusted } as Event);
  return { audio, context, sources, gain, settings, target, createContext, fetch, gesture };
}

export async function flushAudio() {
  // Fetch, arrayBuffer and decode are separate asynchronous browser boundaries.
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}
