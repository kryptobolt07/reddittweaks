export const backdropUrls = new WeakMap<Element, string>();
// Deleted i.redd.it images 404 or come back as Reddit's 130x60 "image was probably deleted"
// placeholder. Replace either with an honest, fixed-size notice instead of stretching it.
export const isRemovedPlaceholder = (img: HTMLImageElement) =>
  img.naturalWidth === 130 && img.naturalHeight === 60;
export function watchUnavailable(img: HTMLImageElement, frame: HTMLElement, doc: Document, compact: boolean) {
  const replace = () => {
    const note = doc.createElement('div');
    note.className = 'rt-media-unavailable' + (compact ? ' rt-media-unavailable-compact' : '');
    note.dataset.rtRecoveredText = 'true';
    note.setAttribute('role', 'img');
    note.setAttribute('aria-label', 'Image no longer available');
    note.textContent = compact ? 'No image' : 'Image no longer available';
    frame.replaceChildren(note);
    frame.classList.add('rt-media-unavailable-frame');
  };
  img.addEventListener('error', replace, { once: true });
  img.addEventListener(
    'load',
    () => {
      if (isRemovedPlaceholder(img)) replace();
    },
    { once: true }
  );
}
export function hydrateBackdrop(stage: Element, doc: Document) {
  const url = backdropUrls.get(stage);
  if (!url) return;
  backdropUrls.delete(stage);
  const backdrop = doc.createElement('img');
  backdrop.className =
    'absolute top-1/2 -translate-y-1/2 start-0 w-full h-full opacity-30 object-cover scale-[1.2] post-background-image-filter rt-media-backdrop';
  backdrop.alt = '';
  backdrop.setAttribute('role', 'presentation');
  backdrop.src = url;
  backdrop.loading = 'lazy';
  backdrop.decoding = 'async';
  backdrop.referrerPolicy = 'no-referrer';
  stage.prepend(backdrop);
}
export function hydrateBackdrops(
  root: ParentNode | null | undefined,
  doc: Document = (root as Node | null | undefined)?.ownerDocument || globalThis.document
) {
  if (!root?.querySelectorAll) return;
  for (const stage of root.querySelectorAll('.media-lightbox-img')) {
    if (!backdropUrls.has(stage)) continue;
    const slide = stage.closest?.('.rt-gallery-slide') as HTMLElement | null | undefined;
    if (slide && slide.hidden) continue;
    hydrateBackdrop(stage, doc);
  }
}
