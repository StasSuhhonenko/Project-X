/**
 * Cosmos Outbound composition. This module does not use the shared visit world:
 * it loads its own definition and mounts its own React tree and Three.js scene.
 * The slice adds its world model, store and screens here.
 */
import type { MountGame } from '@engine/app/module-app';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { loadModuleDefinition } from './module-definition';
import { PlaceholderScreen } from './shell/placeholder-screen';

export const mountGame: MountGame = async host => {
  const definition = await loadModuleDefinition();
  document.title = definition.title;
  const root = createRoot(host);
  root.render(
    <StrictMode>
      <PlaceholderScreen title={definition.title} />
    </StrictMode>
  );
  return () => root.unmount();
};
