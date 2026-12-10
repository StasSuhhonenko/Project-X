/// <reference types="vite/client" />

/** Vite resolves exactly one reviewed module; no runtime arbitrary code loading.
 * Only the host (`main.tsx`) imports it. */
declare module 'selected-game-app' {
  export const mountGame: import('./app/module-app').MountGame;
}
