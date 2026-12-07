/* Lazy-adopted styles for Download Media (adopted via RTCore.adoptStyles when enabled). */
(() => {
  'use strict';
  globalThis.RTDownloadMediaStyles = `
.rt-download-action {
  display: inline-flex;
  flex: 0 0 auto;
}
.rt-download-menu {
  box-sizing: border-box;
  width: min(18rem, calc(100vw - 16px));
  max-height: min(25.5rem, calc(100dvh - 16px));
  padding: 4px 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  border-radius: 8px;
  background: var(--color-neutral-background, #fff);
  color: var(--color-secondary-onBackground, #181c1f);
  box-shadow:
    0 4px 8px rgba(0, 0, 0, 0.1),
    0 6px 12px rgba(0, 0, 0, 0.25);
  white-space: normal;
}
.rt-download-submenu {
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  white-space: normal;
  max-width: min(22rem, calc(100vw - 2rem));
  max-height: min(25.5rem, calc(100dvh - 2rem));
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
.rt-download-menu [role="menuitem"],
.rt-download-submenu [role="menuitem"] {
  min-width: 0;
}
.rt-download-menu [role="menuitem"]:focus-visible,
.rt-download-submenu [role="menuitem"]:focus-visible {
  outline: 2px solid var(--color-focus, #ff4500);
  outline-offset: -2px;
}
.rt-download-menu .rt-download-label,
.rt-download-menu .rt-download-caption,
.rt-download-submenu .rt-download-label,
.rt-download-submenu .rt-download-caption {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rt-download-menu [aria-disabled="true"],
.rt-download-submenu [aria-disabled="true"] {
  opacity: 0.55;
  cursor: default;
}
.rt-download-error {
  margin: 4px 8px 6px;
  padding: 6px 8px;
  border-radius: 6px;
  background: var(--color-danger-background, #ffe6e0);
  color: var(--color-danger-content, #b8001f);
  font-size: 12px;
  line-height: 16px;
}
@media (max-width: 767.98px) {
  #post-overflow-menu-bottom-sheet .rt-download-submenu {
    max-width: none;
    max-height: none;
    overflow: visible;
  }
}
`;
})();
