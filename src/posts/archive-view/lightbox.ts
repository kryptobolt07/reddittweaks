import type { ArchiveLightboxOptions } from '../archive-view';
import { imageUrl } from './shared';

export type IconName = 'prev' | 'next' | 'close';
export const SVG = 'http://www.w3.org/2000/svg';
export const ICON_PATHS: Record<IconName, string> = {
  prev: 'M12.5 16.4a.9.9 0 0 1-.64-.26l-5.5-5.5a.9.9 0 0 1 0-1.28l5.5-5.5a.9.9 0 1 1 1.28 1.28L8.27 10l4.87 4.86a.9.9 0 0 1-.64 1.54Z',
  next: 'M7.5 16.4a.9.9 0 0 1-.64-1.54L11.73 10 6.86 5.14a.9.9 0 1 1 1.28-1.28l5.5 5.5a.9.9 0 0 1 0 1.28l-5.5 5.5a.9.9 0 0 1-.64.26Z',
  close:
    'm11.273 10 5.363-5.363a.9.9 0 10-1.273-1.273L10 8.727 4.637 3.364a.9.9 0 10-1.273 1.273L8.727 10l-5.363 5.363a.9.9 0 101.274 1.273L10 11.273l5.363 5.363a.897.897 0 001.274 0 .9.9 0 000-1.273L11.275 10h-.002Z'
};
export function icon(name: IconName, doc: Document = globalThis.document, size = 16) {
  const svg = doc.createElementNS(SVG, 'svg');
  for (const [k, v] of Object.entries({
    fill: 'currentColor',
    width: String(size),
    height: String(size),
    viewBox: '0 0 20 20',
    'aria-hidden': 'true'
  }))
    svg.setAttribute(k, v);
  const p = doc.createElementNS(SVG, 'path');
  p.setAttribute('d', ICON_PATHS[name] || '');
  svg.append(p);
  return svg;
}
const activeLightboxes = new WeakMap<Document, (options?: { restoreFocus?: boolean }) => void>();
export function openLightbox(
  url: unknown,
  {
    alt = '',
    items = null,
    index = 0,
    trigger = null,
    doc = globalThis.document
  }: ArchiveLightboxOptions = {}
): HTMLElement | null {
  const list = (Array.isArray(items) && items.length ? items : [{ url, alt }])
    .map((item) => ({
      url: imageUrl((item as { url: string })?.url || item),
      alt: String((item as { alt?: string })?.alt ?? alt)
    }))
    .filter((item) => item.url);
  if (!list.length) return null;
  activeLightboxes.get(doc)?.({ restoreFocus: false });
  doc.querySelector('[data-rt-ui="archive-lightbox"]')?.remove();
  let current = Math.max(0, Math.min(list.length - 1, Number(index) || 0));
  const dialog = doc.createElement('div');
  dialog.className = 'rt-lightbox';
  dialog.dataset.rtUi = 'archive-lightbox';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', 'Image preview');
  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'rt-lightbox-close';
  closeBtn.setAttribute('aria-label', 'Close image preview');
  closeBtn.append(icon('close', doc, 20));
  const stage = doc.createElement('div');
  stage.className = 'rt-lightbox-stage';
  const img = doc.createElement('img');
  img.className = 'rt-lightbox-img';
  img.referrerPolicy = 'no-referrer';
  img.decoding = 'async';
  stage.append(img);
  let prevBtn: HTMLButtonElement | null = null,
    nextBtn: HTMLButtonElement | null = null,
    counter: HTMLSpanElement | null = null,
    closed = false;
  const sync = () => {
    const item = list[current];
    img.src = item.url;
    img.alt = item.alt || alt;
    if (counter) counter.textContent = current + 1 + ' / ' + list.length;
    if (prevBtn) {
      prevBtn.disabled = current <= 0;
      prevBtn.hidden = current <= 0;
    }
    if (nextBtn) {
      nextBtn.disabled = current >= list.length - 1;
      nextBtn.hidden = current >= list.length - 1;
    }
  };
  const cleanup = ({ restoreFocus = true }: { restoreFocus?: boolean } = {}) => {
    if (closed) return;
    closed = true;
    if (activeLightboxes.get(doc) === cleanup) activeLightboxes.delete(doc);
    doc.removeEventListener('keydown', onKey, true);
    dialog.remove();
    if (restoreFocus && trigger?.isConnected) trigger.focus?.({ preventScroll: true });
  };
  activeLightboxes.set(doc, cleanup);
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      cleanup();
      return;
    }
    if (list.length > 1 && event.key === 'ArrowLeft' && current > 0) {
      event.preventDefault();
      current--;
      sync();
    } else if (list.length > 1 && event.key === 'ArrowRight' && current < list.length - 1) {
      event.preventDefault();
      current++;
      sync();
    }
  };
  closeBtn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    cleanup();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog || event.target === stage) {
      event.preventDefault();
      event.stopPropagation();
      cleanup();
    }
  });
  dialog.append(closeBtn, stage);
  if (list.length > 1) {
    counter = doc.createElement('span');
    counter.className = 'rt-lightbox-counter';
    counter.setAttribute('aria-live', 'polite');
    prevBtn = doc.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'rt-lightbox-nav rt-lightbox-prev';
    prevBtn.setAttribute('aria-label', 'Previous image');
    prevBtn.append(icon('prev', doc, 20));
    nextBtn = doc.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'rt-lightbox-nav rt-lightbox-next';
    nextBtn.setAttribute('aria-label', 'Next image');
    nextBtn.append(icon('next', doc, 20));
    prevBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (current > 0) {
        current--;
        sync();
      }
    });
    nextBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (current < list.length - 1) {
        current++;
        sync();
      }
    });
    dialog.append(counter, prevBtn, nextBtn);
  }
  sync();
  doc.body?.append(dialog);
  doc.addEventListener('keydown', onKey, true);
  closeBtn.focus?.({ preventScroll: true });
  return dialog;
}
