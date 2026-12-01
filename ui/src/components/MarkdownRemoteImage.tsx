import { useEffect, useRef, useState, type ComponentProps } from "react";
import { ImageDown } from "lucide-react";

/**
 * Remote images a person chose to load. Kept for the life of the page only:
 * a reload asks again. It outlives the component so a row that is unmounted
 * and mounted again (virtualized threads) does not ask twice.
 */
const loadedRemoteImageSrcs = new Set<string>();

const BOARD_ORIGIN_FALLBACK = "http://paperclip-board.invalid/";

/**
 * The host of an image that lives on another origin than the board, or null
 * when the image is the board's own (relative, same origin, `data:`, `blob:`).
 * Rendering a remote image tells its host that, when and from where the
 * content was read, so it is only requested on a click.
 */
export function remoteImageHost(src: string | null | undefined): string | null {
  const value = src?.trim();
  if (!value) return null;
  if (/^(?:data|blob):/i.test(value)) return null;
  const base = typeof window === "undefined" ? BOARD_ORIGIN_FALLBACK : window.location.href;
  try {
    const url = new URL(value, base);
    if (url.origin === new URL(base).origin) return null;
    return url.host || url.protocol;
  } catch {
    return "another site";
  }
}

/** A markdown image. One from another origin waits for a click before it is requested. */
export function MarkdownImage({ src, alt, ...imgProps }: ComponentProps<"img">) {
  const host = remoteImageHost(src);
  const [, setLoadCount] = useState(0);
  const focusAfterLoad = useRef(false);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const waiting = Boolean(host && src && !loadedRemoteImageSrcs.has(src));

  useEffect(() => {
    if (waiting || !focusAfterLoad.current) return;
    focusAfterLoad.current = false;
    if (imageRef.current?.tabIndex === 0) imageRef.current.focus();
  }, [waiting]);

  if (waiting && src) {
    return (
      <button
        type="button"
        className="paperclip-markdown-remote-image"
        data-markdown-remote-image
        title={src}
        aria-label={alt ? `Load image from ${host}: ${alt}` : `Load image from ${host}`}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          loadedRemoteImageSrcs.add(src);
          focusAfterLoad.current = true;
          setLoadCount((count) => count + 1);
        }}
      >
        <ImageDown aria-hidden="true" />
        <span>Load image from {host}</span>
        {alt ? <span className="paperclip-markdown-remote-image-alt">{alt}</span> : null}
      </button>
    );
  }

  return <img {...imgProps} ref={imageRef} src={src} alt={alt ?? ""} />;
}
