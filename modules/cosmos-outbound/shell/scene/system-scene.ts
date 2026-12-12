import { Color, Scene, WebGLRenderer } from 'three';
import { modelYaw } from '@engine/rendering/three/camera';
import { createCameraRig } from './camera-rig';
import { loadModels } from './models';
import { attachPicking } from './picking';
import { bubbleOpacity, chordEffect, minimumSizeScale, targetViewWidth, type ScreenObject } from './scene-math';
import { createSpacetimeEffects, SHIP_LAYER } from './spacetime-effects';
import { createStarfield } from './starfield';
import { createSystemObjects } from './system-objects';
import type { SystemViewportProps } from './system-viewport';

/** This owner alone schedules frames. All state and callbacks are read through
 * the current-props function; UI changes do not replace the WebGL context. */
export function startSystemScene(
  host: HTMLElement,
  props: () => SystemViewportProps,
  onFailure: (message: string) => void
): () => void {
  const abort = new AbortController();
  const cleanups: (() => void)[] = [];
  let disposed = false;
  let frame = 0;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    abort.abort();
    cancelAnimationFrame(frame);
    // Cleanup continues even if a driver refuses one disposal operation.
    cleanups.reverse().forEach(cleanup => {
      try {
        cleanup();
      } catch {
        /* Release the remaining owners too. */
      }
    });
    cleanups.length = 0;
  };
  const fail = (error: unknown) => {
    if (disposed) return;
    onFailure(error instanceof Error ? error.message : String(error));
    dispose();
  };

  const mount = async () => {
    const viewport = { width: Math.max(1, host.clientWidth), height: Math.max(1, host.clientHeight) };
    const renderer = new WebGLRenderer({ antialias: true });
    cleanups.push(() => {
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    });
    renderer.domElement.dataset.sceneRenderer = 'three';
    Object.assign(renderer.domElement.style, { display: 'block', width: '100%', height: '100%', touchAction: 'none' });
    host.appendChild(renderer.domElement);
    const contextLost = (event: Event) => {
      event.preventDefault();
      fail(new Error('The graphics context was lost.'));
    };
    renderer.domElement.addEventListener('webglcontextlost', contextLost);
    cleanups.push(() => renderer.domElement.removeEventListener('webglcontextlost', contextLost));

    const overlay = document.createElement('div');
    Object.assign(overlay.style, { position: 'absolute', inset: '0', pointerEvents: 'none', overflow: 'hidden' });
    const fade = document.createElement('div');
    Object.assign(fade.style, {
      position: 'absolute',
      inset: '0',
      pointerEvents: 'none',
      opacity: '0',
      background: 'radial-gradient(ellipse at center, #101c30, #02040a 70%)',
    });
    host.append(overlay, fade);
    cleanups.push(() => {
      overlay.remove();
      fade.remove();
    });

    const initial = props().getState();
    const rig = createCameraRig(viewport, targetViewWidth(initial.travel.mode));
    const scene = new Scene();
    scene.background = new Color(0x03070f);
    scene.add(rig.camera);
    cleanups.push(() => scene.clear());
    const stars = createStarfield();
    rig.camera.add(stars.root);
    cleanups.push(stars.dispose);
    rig.camera.layers.enable(SHIP_LAYER);
    const effects = createSpacetimeEffects();
    cleanups.push(effects.dispose);
    let dirty = true;
    let previousDpr = 0;
    const observer = new ResizeObserver(() => {
      dirty = true;
    });
    observer.observe(host);
    cleanups.push(() => observer.disconnect());

    const models = await loadModels(abort.signal);
    if (disposed) {
      models.dispose();
      return;
    }
    cleanups.push(models.dispose);
    const ship = models.instantiate('ship');
    ship.root.traverse(part => part.layers.set(SHIP_LAYER));
    scene.add(ship.root);
    let systemId = '';
    let system: ReturnType<typeof createSystemObjects> | null = null;
    cleanups.push(() => system?.dispose());
    let screenObjects: readonly ScreenObject[] = [];
    const picking = attachPicking(renderer.domElement, rig.camera, () => {
      const current = props();
      const state = current.getState();
      return {
        objects: state.systemId === systemId ? screenObjects : [],
        docked: state.travel.mode === 'docked',
        onSelect: current.onSelect,
        onCursorWorld: current.onCursorWorld,
      };
    });
    cleanups.push(picking.dispose);
    let previousTime: number | null = null;
    let previousMode = initial.travel.mode;
    let catchAge = Infinity;
    let arrivalAge = Infinity;
    const draw = (milliseconds: number) => {
      if (disposed) return;
      try {
        const current = props();
        const state = current.getState();
        const firstFrame = previousTime === null;
        const seconds = previousTime === null ? 0 : Math.min(0.1, Math.max(0, (milliseconds - previousTime) / 1000));
        previousTime = milliseconds;
        catchAge += seconds;
        arrivalAge += seconds;
        if (previousMode === 'rail' && state.travel.mode !== 'rail') catchAge = 0;
        if (previousMode === 'port-transit' && state.travel.mode !== 'port-transit') arrivalAge = 0;
        previousMode = state.travel.mode;
        if (systemId !== state.systemId) {
          if (system) {
            scene.remove(system.root);
            system.dispose();
            system = null;
          }
          const definition = current.content.systems.find(item => item.id === state.systemId);
          if (!definition) throw new Error('The current system is unavailable.');
          system = createSystemObjects(definition, models, overlay);
          systemId = state.systemId;
          scene.add(system.root);
          screenObjects = [];
        }
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const resized = dirty || previousDpr !== dpr;
        if (resized) {
          viewport.width = Math.max(1, host.clientWidth);
          viewport.height = Math.max(1, host.clientHeight);
          renderer.setPixelRatio(dpr);
          renderer.setSize(viewport.width, viewport.height, false);
          effects.resize(Math.max(1, Math.floor(viewport.width * dpr)), Math.max(1, Math.floor(viewport.height * dpr)));
          previousDpr = dpr;
          dirty = false;
        }
        const metresPerPixel = rig.update(state.ship.position, targetViewWidth(state.travel.mode), seconds);
        picking.reproject(resized);
        stars.resize(viewport.width * metresPerPixel, viewport.height * metresPerPixel);
        ship.root.position.set(state.ship.position.x, 0, state.ship.position.y);
        ship.root.rotation.y = modelYaw(state.ship.heading);
        // Effect sizes follow the displayed ship, including its minimum pixel size.
        const shipSize = ship.diameter * minimumSizeScale(ship.diameter, 28, metresPerPixel);
        const chord = chordEffect(state.travel, current.content.portTransitSeconds, arrivalAge);
        // The ship drops through the opened brane into the bulk.
        ship.root.scale.setScalar((shipSize / ship.diameter) * (1 - 0.75 * chord.sink));
        ship.root.visible = state.travel.mode !== 'docked';
        screenObjects = system!.update(metresPerPixel, current.selectedId, rig.project);
        fade.style.opacity = String(chord.fade);
        effects.render(renderer, scene, rig.camera, {
          ship: state.ship.position,
          heading: state.ship.heading,
          bubble: bubbleOpacity(state.travel, current.content.railLaunchSeconds, catchAge),
          bubbleRadius: shipSize * 2,
          grid: chord.grid,
          throat: chord.throat,
          throatRadius: shipSize * 2.5,
          gridSpacing: metresPerPixel * 48,
          seconds: milliseconds / 1000,
        });
        if (disposed) return;
        if (firstFrame) cleanups.push(current.onReady(picking.resetCursor));
        frame = requestAnimationFrame(draw);
      } catch (error) {
        fail(error);
      }
    };
    frame = requestAnimationFrame(draw);
  };
  void mount().catch(fail);
  return dispose;
}
