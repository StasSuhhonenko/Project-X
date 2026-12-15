interface Point {
  readonly x: number;
  readonly y: number;
}

/** One replaceable cosmetic clip. Time is measured in original game frames;
 * display samples and captures cannot advance its lifetime or draw randomness. */
export function createCargoPodModel(random: () => number = Math.random) {
  let pod: {
    frame: number;
    camera: Point;
    drift: number;
    previous: { frame: number; scroll: Point };
    current: { frame: number; scroll: Point };
  } | null = null;
  return {
    spawn(frame: number, camera: Point) {
      // Both original draws are retained even though only the y drift is used.
      const x = Math.floor(random() * 2) - Math.floor(random() * 2);
      const y = Math.floor(random() * 2) - Math.floor(random() * 2);
      void x;
      pod = {
        frame,
        camera: { ...camera },
        drift: y,
        previous: { frame, scroll: { x: 0, y: 0 } },
        current: { frame, scroll: { x: 0, y: 0 } },
      };
    },
    clear: () => {
      pod = null;
    },
    /** Add each completed interval at its own zoom. Changing zoom must never
     * rescale the screen displacement that a pod has already accumulated. */
    advance(frame: number, camera: Point, zoom: number) {
      if (!pod || frame <= pod.current.frame) return;
      pod.previous = pod.current;
      pod.current = {
        frame,
        scroll: {
          x: pod.previous.scroll.x + (pod.camera.x - camera.x) / zoom,
          y: pod.previous.scroll.y + (pod.camera.y - camera.y) / zoom,
        },
      };
      pod.camera = { ...camera };
    },
    sample(frame: number) {
      if (!pod) return null;
      const age = Math.max(0, frame - pod.frame);
      if (age >= 100) return null;
      const interval = pod.current.frame - pod.previous.frame;
      const fraction = interval > 0 ? Math.max(0, Math.min(1, (frame - pod.previous.frame) / interval)) : 1;
      const scroll = {
        x: pod.previous.scroll.x + (pod.current.scroll.x - pod.previous.scroll.x) * fraction,
        y: pod.previous.scroll.y + (pod.current.scroll.y - pod.previous.scroll.y) * fraction,
      };
      return {
        x: 298 + scroll.x + pod.drift * age,
        y: 195 + scroll.y + pod.drift * age,
        rotationDegrees: age * 10,
        alpha: 1 - age / 100,
      };
    },
  };
}
