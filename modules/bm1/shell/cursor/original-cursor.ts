/** The source pointer remains active across entry, loading and gameplay scenes. */
import { z } from 'zod';
import { runtimeAssetUrl } from '../artwork/runtime-assets';
import raw from './cursor-art.json';

const art = z
  .object({
    file: z.literal('original-arrow.png'),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    scale: z.number().positive(),
    hotspot: z.object({ x: z.number().nonnegative(), y: z.number().nonnegative() }),
  })
  .parse(raw);

/** CSS cursor dimensions and hotspot use screen pixels, independent of DPR.
 * The bitmap's offset is already in stage pixels after its source scale. */
export function originalCursorGeometry(stageScale: number) {
  if (!Number.isFinite(stageScale) || stageScale <= 0) throw Error('Cursor stage scale must be positive and finite.');
  const scale = Math.min(stageScale, 128 / (Math.max(art.width, art.height) * art.scale));
  return {
    width: Math.max(1, Math.ceil(art.width * art.scale * scale)),
    height: Math.max(1, Math.ceil(art.height * art.scale * scale)),
    hotspotX: Math.round(art.hotspot.x * scale),
    hotspotY: Math.round(art.hotspot.y * scale),
  };
}

const stageSelectors = ['.bm1-game-stage', '.bm1-stage-frame', '.bm1-terminal-stage-shell'];

/** One client owns this binding. Individual scenes must not restore the OS
 * cursor when they unmount; source resets and Options decide attachment. */
export function createOriginalCursor() {
  const style = document.createElement('style');
  document.head.append(style);
  const image = new Image();
  let disposed = false;
  let loaded = false;
  let enabled = true;
  let stage: Element | null = null;
  let lastGeometry = '';
  const rebuild = () => {
    if (disposed || !loaded || !enabled) return;
    const bounds = stage?.getBoundingClientRect();
    const scale =
      bounds && bounds.width > 0 ? bounds.width / 600 : Math.min(window.innerWidth / 600, window.innerHeight / 450);
    if (scale <= 0) return;
    const geometry = originalCursorGeometry(scale);
    const key = JSON.stringify(geometry);
    if (key === lastGeometry) return;
    const canvas = document.createElement('canvas');
    canvas.width = geometry.width;
    canvas.height = geometry.height;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    // Override authored pointer/text declarations so every original panel uses
    // the same registration point. Touch devices keep their normal behavior.
    const cursorSelectors = stageSelectors.flatMap(selector => [selector, `${selector} *`]).join(', ');
    style.textContent = `@media (any-hover: hover) { ${cursorSelectors} { cursor: url("${canvas.toDataURL('image/png')}") ${geometry.hotspotX} ${geometry.hotspotY}, auto !important; } }`;
    lastGeometry = key;
  };
  const resize = new ResizeObserver(rebuild);
  const findStage = () => {
    if (disposed || stage?.isConnected) return;
    const next = document.querySelector(stageSelectors.join(', '));
    if (next === stage) return;
    resize.disconnect();
    stage = next;
    if (stage) resize.observe(stage);
    rebuild();
  };
  const mutations = new MutationObserver(findStage);
  mutations.observe(document.body, { childList: true, subtree: true });
  window.addEventListener('resize', rebuild);
  image.onload = () => {
    loaded = true;
    findStage();
    rebuild();
  };
  image.onerror = () => {
    style.textContent = '';
  };
  image.src = runtimeAssetUrl(`assets/cursor/${art.file}`);
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    resize.disconnect();
    mutations.disconnect();
    window.removeEventListener('resize', rebuild);
    image.onload = null;
    image.onerror = null;
    style.remove();
  };
  return Object.freeze({
    setEnabled: (value: boolean) => {
      if (disposed || enabled === value) return;
      enabled = value;
      if (!enabled) {
        style.textContent = '';
        lastGeometry = '';
        return;
      }
      findStage();
      rebuild();
    },
    dispose,
  });
}
