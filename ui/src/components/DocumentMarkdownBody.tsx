import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { buildDocumentAnnotationHash, parseDocumentAnnotationHash } from "@/lib/document-annotation-hash";
import { ImageGalleryModal, type GalleryMediaItem } from "./ImageGalleryModal";
import { MarkdownBody } from "./MarkdownBody";

type DocumentMarkdownBodyProps = Omit<ComponentProps<typeof MarkdownBody>, "onImageClick"> & {
  documentKey: string;
  revisionId?: string;
  currentIssueId?: string;
};

export function DocumentMarkdownBody({ documentKey, revisionId, documentIssueId, currentIssueId, ...props }: DocumentMarkdownBodyProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const locationRef = useRef(location);
  locationRef.current = location;
  const containerRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLImageElement | null>(null);
  // `positions[i]` is the place of `items[i]` among all images of the document.
  const [gallery, setGallery] = useState<{ items: GalleryMediaItem[]; positions: number[] }>({ items: [], positions: [] });
  const target = parseDocumentAnnotationHash(location.hash);
  const matchesDocument = target?.documentKey === documentKey
    && target.revisionId === revisionId
    && (target.documentIssueId ?? currentIssueId) === (documentIssueId ?? currentIssueId);
  const image = matchesDocument ? target.image : undefined;

  // Every image of the document in order. One on another origin that still waits for its click
  // stands as a control, not an image: it keeps its place, so the position in a shared link
  // stays the same, and the viewer leaves it out, so opening the viewer requests nothing.
  const readImages = useCallback(() =>
    Array.from(containerRef.current?.querySelectorAll<HTMLElement>(
      ".paperclip-markdown img[src], .paperclip-markdown [data-markdown-remote-image]",
    ) ?? []).filter((element) => !(element instanceof HTMLImageElement) || Boolean(element.getAttribute("src"))), []);

  const syncGallery = useCallback(() => {
    const images = readImages();
    const positions = images.flatMap((element, position) => (element instanceof HTMLImageElement ? [position] : []));
    setGallery({
      positions,
      items: positions.map((position) => {
        const element = images[position] as HTMLImageElement;
        return {
          id: String(position),
          contentPath: element.getAttribute("src")!,
          downloadPath: element.getAttribute("src")!,
          contentType: "image/*",
          originalFilename: element.alt || `Image ${position + 1}`,
        };
      }),
    });
    return images;
  }, [readImages]);

  useEffect(() => {
    if (!image) return;
    const shown = syncGallery()[image - 1];
    if (!returnFocusRef.current?.isConnected) returnFocusRef.current = shown instanceof HTMLImageElement ? shown : null;
  }, [image, props.children, syncGallery]);

  const updateImage = useCallback((index?: number) => {
    const location = locationRef.current;
    const current = parseDocumentAnnotationHash(location.hash);
    const sameDocument = current?.documentKey === documentKey
      && current.revisionId === revisionId
      && (current.documentIssueId ?? currentIssueId) === (documentIssueId ?? currentIssueId);
    const hash = buildDocumentAnnotationHash({
      ...(sameDocument ? current : { documentKey, threadId: null, commentId: null }),
      revisionId,
      documentIssueId: sameDocument ? current.documentIssueId : documentIssueId,
      image: index === undefined ? undefined : index + 1,
    });
    navigate({ pathname: location.pathname, search: location.search, hash }, { replace: true, state: location.state });
  }, [currentIssueId, documentIssueId, documentKey, navigate, revisionId]);

  const openImage = useCallback((_src: string, element: HTMLImageElement) => {
    // Read again: an image loaded by its click since the last read is part of the viewer now.
    const index = syncGallery().indexOf(element);
    if (index < 0) return;
    returnFocusRef.current = element;
    updateImage(index);
  }, [syncGallery, updateImage]);

  const shownIndex = image ? gallery.positions.indexOf(image - 1) : -1;

  return (
    <div ref={containerRef}>
      <MarkdownBody replayContent="work" {...props} documentIssueId={documentIssueId} onImageClick={openImage} />
      <ImageGalleryModal
        items={gallery.items}
        initialIndex={Math.max(shownIndex, 0)}
        open={shownIndex >= 0}
        onIndexChange={(index) => updateImage(gallery.positions[index])}
        onOpenChange={(open) => { if (!open) updateImage(); }}
        returnFocusRef={returnFocusRef}
      />
    </div>
  );
}
