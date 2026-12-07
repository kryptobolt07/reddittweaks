// Shared style-sheet adopter: delegates to RTCore.adoptStyles when present, otherwise manages a
// <style data-rt-sheet="id"> element directly. An empty cssText removes the sheet.
export function adoptCss(doc: Document | null | undefined, id: string, cssText?: string | null) {
  if (globalThis.RTCore?.adoptStyles) return globalThis.RTCore.adoptStyles(doc, id, cssText);
  let el: Element | null | undefined = doc?.querySelector?.(`style[data-rt-sheet="${id}"]`);
  if (!cssText) {
    el?.remove();
    return null;
  }
  if (!el && doc?.createElement) {
    el = doc.createElement('style');
    el.setAttribute('data-rt-sheet', id);
    (doc.head || doc.documentElement)?.append(el);
  }
  if (el) el.textContent = cssText;
  return el || null;
}
