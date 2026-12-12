/** Cached pages resume with the same mounted game and the same exit listener. */
export function disposeOnPageExit(target: Window, dispose: () => void): void {
  const onHide = (event: PageTransitionEvent) => {
    if (event.persisted) return;
    target.removeEventListener('pagehide', onHide);
    dispose();
  };
  target.addEventListener('pagehide', onHide);
}
