/**
 * Browser host. It owns the page's root element and lifetime and nothing else:
 * the build-selected module mounts its own content, store, UI and renderer.
 */
import { disposeOnPageExit } from './platform/browser/page-lifetime';
import './styles.css';

async function bootstrap(): Promise<void> {
  const host = document.querySelector<HTMLElement>('#root');
  if (!host) throw new Error('Application root element #root is missing.');
  // Import inside this boundary so a missing module chunk, invalid content or a
  // failed mount reaches the visible startup failure below.
  const { mountGame } = await import('selected-game-app');
  const dispose = await mountGame(host);
  disposeOnPageExit(window, dispose);
}

void bootstrap().catch(error => {
  const message = error instanceof Error ? error.message : String(error);
  const host = document.querySelector<HTMLElement>('#root');
  if (!host) throw error;
  host.innerHTML = '';
  const failure = document.createElement('main');
  failure.className = 'startup-failure';
  failure.textContent = `The game could not start: ${message}`;
  host.appendChild(failure);
  console.error(error);
});
