/**
 * The one capability every selected game module gives the browser host.
 *
 * The host owns only the page's root element and the page lifetime. The module
 * owns everything inside: content loading and validation, its world model and
 * store, its UI and its renderer. This lets games with different world models
 * share the host without sharing a simulation.
 *
 * Contract:
 * - `mountGame` renders into `host` and resolves once the game is mounted.
 *   Rejecting before anything is published lets the host show its startup
 *   failure message in the same element.
 * - The resolved function releases everything the module created. The host
 *   calls it once, when the page is being hidden for good.
 */
export type DisposeGame = () => void;
export type MountGame = (host: HTMLElement) => Promise<DisposeGame>;
