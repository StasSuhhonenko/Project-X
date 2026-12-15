/** Paint the actual decoded image nodes, so changing a pose cannot start another fetch. */
import { useCallback } from 'react';
import { artworkStore } from '../artwork/artwork-lifetime';
import type { ArtworkStore } from '../artwork/artwork-store';
import { useArtwork } from '../artwork/use-artwork';
import { terminalAsset, terminalContent } from './terminal-content';

export const explosionFiles = terminalContent.death.map(pose => pose.file);
export const terminalPaintFiles = ['terminal-page-26.svg', terminalContent.control.file];

export function useTerminalArtwork(files: readonly string[] = terminalPaintFiles, store: ArtworkStore = artworkStore) {
  const artwork = useArtwork(files.map(terminalAsset), true, store);
  const decoded = files.map(file => [file, store.decodedImage(terminalAsset(file))] as const);
  const images: ReadonlyMap<string, HTMLImageElement> | null =
    artwork.ready === 'ready' && decoded.every(([, image]) => image !== null)
      ? new Map(decoded as readonly (readonly [string, HTMLImageElement])[])
      : null;
  return { ...artwork, images };
}

export function TerminalPlane({ image, opacity = 1 }: { readonly image: HTMLImageElement; readonly opacity?: number }) {
  const attach = useCallback(
    (host: HTMLDivElement | null) => {
      if (!host) return;
      image.alt = '';
      image.style.width = '100%';
      image.style.height = '100%';
      host.replaceChildren(image);
    },
    [image]
  );
  return <div className="bm1-terminal-plane" ref={attach} style={{ opacity }} />;
}
