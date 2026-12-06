/* Lazy-adopted styles for Visual Search & Reverse Image Search (adopted via RTCore.adoptStyles when enabled). */
(() => {
  'use strict';
  globalThis.RTVisualSearchStyles = `
/* Visual Search (infini.wtf) — 1:1 Reddit theme tokens, desktop 3-col / phone 2-col grid,
   pre-paint transition gate, and zero horizontal overflow on phones. */

/* Suppress Reddit's native search results and filters before first paint on active visual searches.
   Include a 6s failsafe reveal if the controller has not marked data-rt-visual-ready yet. */
@keyframes rt-visual-failsafe {
  to {
    visibility: visible;
    position: static;
    pointer-events: auto;
  }
}

html[data-rt-visual-active]
  main
  > div.bg-neutral-background:not([data-rt-ui]):not(:has([data-rt-ui="visual-search"])),
html[data-rt-visual-active] main search-media-feed:not([data-rt-ui] *),
html[data-rt-visual-active] main [data-testid="search-sdui-post"]:not([data-rt-ui] *),
html[data-rt-visual-active] main [data-testid="search-sdui-comment-unit"]:not([data-rt-ui] *),
html[data-rt-visual-active] main [data-testid="search-error-message"]:not([data-rt-ui] *),
html[data-rt-visual-active] main #empty-search-results:not([data-rt-ui] *),
html[data-rt-visual-active] main shreddit-search-load-more:not([data-rt-ui] *),
html[data-rt-visual-active] [slot="filters"]:not([data-rt-ui] *),
html[data-rt-visual-active] [data-testid="search-results-filter-spacer"]:not([data-rt-ui] *),
html[data-rt-visual-active] aside[data-testid="search-results-sidebar"] {
  display: none !important;
}

html[data-rt-visual-active]:not([data-rt-visual-ready]) main > div.bg-neutral-background:not([data-rt-ui]) {
  animation: rt-visual-failsafe 0s 6s forwards;
}

[data-rt-visual-hidden] {
  display: none !important;
}

[data-rt-visual-restoring] {
  visibility: hidden !important;
  overflow-anchor: none !important;
  animation: rt-visual-failsafe 0s 0.6s forwards;
}

/* Visual tab badge dot on Reddit's tabgroup when waiting/loading if needed, plus tab parity. */
#search-results-page-tab-visual {
  text-decoration: none;
}

#search-results-page-tabgroup > a[data-rt-visual-tab-muted]:not(:hover) {
  background-color: transparent !important;
}

#search-results-page-tabgroup > a[data-rt-visual-tab-muted]:hover {
  background-color: var(
    --color-secondary-background-hover,
    var(--color-neutral-background-hover, #e5ebee)
  ) !important;
}

#search-results-page-tab-visual[faceplate-tab-selected] {
  background-color: var(--color-secondary-background-selected, #dbe4e9) !important;
}

#search-results-page-tab-visual:not([faceplate-tab-selected]):not(:hover) {
  background-color: transparent !important;
}

#search-results-page-tab-visual:not([faceplate-tab-selected]):hover {
  background-color: var(
    --color-secondary-background-hover,
    var(--color-neutral-background-hover, #e5ebee)
  ) !important;
}

.rt-vs-root {
  display: block;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  box-sizing: border-box;
  color: var(--color-neutral-content-strong, #181c1f);
  font-family: var(--font-sans, system-ui, sans-serif);
  margin: 0;
  padding: 0 0 24px;
}

.rt-vs-root [hidden] {
  display: none !important;
}

/* Filter rail — aligns cleanly with Reddit's desktop [slot="filters"] & mobile overflow rail */
.rt-vs-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
  padding: 4px 0 8px;
  overflow-x: auto;
  scrollbar-width: none;
}

.rt-vs-controls::-webkit-scrollbar {
  display: none;
}

.rt-vs-controls .rt-search-inline-filter {
  margin: 0;
  gap: 6px;
  height: 32px;
  padding: 0 10px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--color-secondary-plain, var(--color-neutral-content-strong, #181c1f));
  font: 600 12px / 16px var(--font-sans, inherit);
}

.rt-vs-controls .rt-search-inline-filter svg {
  width: auto;
  height: auto;
  flex: none;
}

.rt-vs-controls .rt-search-inline-filter:hover {
  background: var(--color-secondary-background-hover, var(--color-neutral-background-hover, #e5ebee));
}

.rt-vs-controls .rt-search-inline-filter[aria-expanded="true"],
.rt-vs-controls .rt-search-inline-filter[data-active="true"],
.rt-vs-controls .rt-search-inline-filter[aria-pressed="true"] {
  background: var(--color-secondary-background-selected, #dbe4e9);
  color: var(--color-neutral-content-strong, #181c1f);
}

.rt-vs-controls .rt-vs-filter-nsfw [icon-name="nsfw-fill-12"] {
  color: var(--color-tags-nsfw-content, #b2007f);
}

.rt-vs-controls .rt-vs-filter-nsfw .rt-community-nsfw-tag {
  color: inherit;
}

.rt-vs-controls .rt-vs-filter-nsfw[aria-pressed="true"] {
  background: color-mix(in srgb, var(--color-tags-nsfw-content, #b2007f) 14%, transparent);
  color: var(--color-tags-nsfw-content, #b2007f);
}

.rt-vs-controls .rt-vs-filter-nsfw[aria-pressed="true"]:hover {
  background: color-mix(in srgb, var(--color-tags-nsfw-content, #b2007f) 20%, transparent);
}

.rt-vs-controls .rt-vs-clear-btn {
  background: transparent;
  color: var(--color-neutral-content-weak, #576f76);
}

.rt-vs-controls .rt-vs-clear-btn:hover {
  background: var(--color-secondary-background-hover, var(--color-neutral-background-hover, #e5ebee));
  color: var(--color-neutral-content-strong, #181c1f);
}

/* Reddit-style top orange route loading indicator */
.rt-vs-progress {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  height: 2px;
  z-index: 2147483640;
  pointer-events: none;
  background: var(--color-brand-background, #ff4500);
  transform-origin: 0 50%;
  transform: scaleX(0.18);
  opacity: 1;
  transition:
    transform 220ms cubic-bezier(0.22, 0.61, 0.36, 1),
    opacity 180ms ease;
  animation: rt-vs-progress-sweep 1.2s ease-out forwards;
}

.rt-vs-progress.is-finishing {
  animation: none;
  transform: scaleX(1);
  opacity: 0;
}

@keyframes rt-vs-progress-sweep {
  0% {
    transform: scaleX(0.12);
  }
  50% {
    transform: scaleX(0.68);
  }
  100% {
    transform: scaleX(0.86);
  }
}

@media (prefers-reduced-motion: reduce) {
  .rt-vs-progress {
    animation: none;
    transform: scaleX(0.75);
  }
}

/* Scope switcher & seed banner (scoped subreddit note, uploaded image preview, similar post reference) */
.rt-vs-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  margin: 0 0 12px;
  padding: 10px 14px;
  border: 1px solid var(--color-neutral-border-weak, #e5ebee);
  border-radius: 12px;
  background: var(--color-neutral-background-weak, #f6f8f9);
  box-sizing: border-box;
  max-width: 100%;
}

.rt-vs-banner-lead {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex: 1 1 220px;
}

.rt-vs-seed-thumb {
  width: 44px;
  height: 44px;
  flex: none;
  border-radius: 8px;
  object-fit: cover;
  background: var(--color-secondary-background, #e5ebee);
}

.rt-vs-banner-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.rt-vs-banner-title {
  font-size: 13px;
  line-height: 18px;
  font-weight: 600;
  color: var(--color-neutral-content-strong, #181c1f);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rt-vs-banner-sub {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 12px;
  line-height: 16px;
  color: var(--color-neutral-content-weak, #576f76);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rt-vs-banner-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  flex: none;
}

.rt-vs-sites {
  display: flex;
  align-items: center;
  flex: 1 1 100%;
  gap: 6px;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}

.rt-vs-sites::-webkit-scrollbar {
  display: none;
}

.rt-vs-sites-label {
  flex: none;
  margin-inline-end: 2px;
  font-size: 12px;
  line-height: 16px;
  color: var(--color-neutral-content-weak, #576f76);
}

.rt-vs-site {
  appearance: none;
  display: inline-flex;
  align-items: center;
  flex: none;
  gap: 6px;
  height: 32px;
  padding: 0 10px 0 7px;
  border: 1px solid var(--color-neutral-border-weak, #e5ebee);
  border-radius: 999px;
  background: var(--color-neutral-background, #fff);
  color: var(--color-neutral-content-strong, #181c1f);
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.rt-vs-site:hover {
  background: var(--color-neutral-background-hover, #e8edef);
}

.rt-vs-site:focus-visible {
  outline: 2px solid var(--color-a-default, #216ba5);
  outline-offset: 2px;
}

.rt-vs-site[data-busy] {
  opacity: 0.6;
  cursor: progress;
}

img.rt-vs-site-icon {
  display: block;
  flex: none;
  margin: 0;
  padding: 1px;
  box-sizing: border-box;
  border-radius: 5px;
  background: #fff;
}

@media (max-width: 767.98px) {
  .rt-vs-site {
    height: 40px;
    font-size: 13px;
  }
}

/* Related searches chip bar */
.rt-vs-related {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 14px;
  padding: 2px 0;
  overflow-x: auto;
  scrollbar-width: none;
  max-width: 100%;
  box-sizing: border-box;
}

.rt-vs-related::-webkit-scrollbar {
  display: none;
}

.rt-vs-related-label {
  flex: none;
  font-size: 12px;
  line-height: 16px;
  font-weight: 600;
  color: var(--color-neutral-content-weak, #576f76);
  white-space: nowrap;
}

.rt-vs-related-pill {
  flex: none;
  display: inline-flex;
  align-items: center;
  height: 32px;
  padding: 0 12px;
  border: 1px solid var(--color-neutral-border-weak, #e5ebee);
  border-radius: 999px;
  background: var(--color-neutral-background, #fff);
  color: var(--color-neutral-content-strong, #181c1f);
  font: 600 12px / 16px var(--font-sans, inherit);
  white-space: nowrap;
  cursor: pointer;
}

.rt-vs-related-pill:hover {
  background: var(--color-neutral-background-hover, #f2f4f5);
}

.rt-vs-related-pill:focus-visible {
  outline: 2px solid var(--color-global-focus, #0045ac);
  outline-offset: 2px;
}

/* Dropzone notice shown while dragging an image over the Visual Search surface */
.rt-vs-root[data-dragging="true"] {
  outline: 2px dashed var(--color-primary-background, #0045ac);
  outline-offset: -4px;
  border-radius: 16px;
}

/* 1:1 Reddit media search masonry (desktop 3 shortest-first columns, phone 2 columns px-16 gap-16) */
.rt-vs-masonry {
  position: relative;
  z-index: 0;
  isolation: isolate;
  display: flex;
  align-items: flex-start;
  gap: 16px;
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  margin: 0;
  padding: 12px 0 16px;
}

.rt-vs-col {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.rt-vs-grid {
  position: relative;
  z-index: 0;
  isolation: isolate;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 20px 16px;
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  margin: 0;
  padding: 12px 0 16px;
}

.rt-vs-tile {
  display: flex;
  flex-direction: column;
  min-width: 0;
  margin: 0;
}

.rt-vs-media-wrap {
  position: relative;
  isolation: isolate;
  width: 100%;
  min-width: 0;
}

.rt-vs-card-link {
  display: block;
  min-width: 0;
  text-decoration: none;
  color: inherit;
}

.rt-vs-card-link:hover .rt-vs-title {
  text-decoration: underline;
}

.rt-vs-card-link:focus-visible {
  outline: 2px solid var(--color-global-focus, #0045ac);
  outline-offset: 2px;
  border-radius: 8px;
}

.rt-vs-media {
  position: relative;
  width: 100%;
  aspect-ratio: 1;
  border-radius: 8px;
  overflow: hidden;
  background: var(--color-neutral-background-weak, #f6f8f9);
}

.rt-vs-img,
.rt-vs-video {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  margin: 0;
  border: 0;
}

.rt-vs-frame {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  border: 0;
  background: transparent;
  opacity: 0;
  pointer-events: none;
  transition: opacity 120ms ease;
}

.rt-vs-video {
  opacity: 0;
}

.rt-vs-media[data-previewing="playing"] .rt-vs-frame,
.rt-vs-media[data-previewing="playing"] .rt-vs-video,
[data-rt-native-video][data-previewing="playing"] .rt-vs-video {
  opacity: 1;
}

[data-rt-native-video] .rt-vs-video {
  pointer-events: none;
  background: #000;
}

[data-rt-native-video] .button-media:has(svg[icon-name="play-fill"]),
[data-rt-native-video][data-previewing="playing"] [data-rt-ui="native-media-play"] {
  display: none;
}

.rt-vs-img-fallback {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
  text-align: center;
  font-size: 12px;
  color: var(--color-neutral-content-weak, #576f76);
}

/* GIFs use Reddit's corner pill. Videos use the same centered mark as the other players. */
.rt-vs-badge {
  position: absolute;
  inset-inline-end: 8px;
  top: 8px;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 24px;
  height: 24px;
  padding: 0 6px;
  box-sizing: border-box;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.6);
  color: #fff;
  pointer-events: none;
  transition: opacity 120ms ease;
}

.rt-vs-video-mark {
  inset-inline-end: auto;
  height: auto;
  padding: 0;
  background: transparent;
}

.rt-vs-badge[data-kind="gif"] svg {
  width: 18px;
  height: 18px;
}

.rt-vs-media[data-previewing="loading"] .rt-vs-badge[data-kind="gif"] {
  animation: rt-vs-badge-wait 900ms ease-in-out infinite alternate;
}

.rt-vs-media[data-previewing="playing"] .rt-vs-badge {
  opacity: 0;
}

.rt-vs-media[data-previewing="failed"] .rt-vs-badge[data-kind="gif"] {
  background: rgba(180, 30, 30, 0.85);
}

@keyframes rt-vs-badge-wait {
  to {
    opacity: 0.45;
  }
}

/* Mouse: two icon-only buttons on hover, bottom right. */
.rt-vs-overlay-actions {
  position: absolute;
  inset-inline-end: 8px;
  bottom: 8px;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  opacity: 0;
  pointer-events: none;
  transition: opacity 120ms ease;
}

.rt-vs-media-wrap:hover .rt-vs-overlay-actions,
.rt-vs-media-wrap:focus-within .rt-vs-overlay-actions {
  opacity: 1;
  pointer-events: auto;
}

.rt-vs-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.6);
  color: #fff;
  cursor: pointer;
}

.rt-vs-icon-btn:hover {
  background: rgba(0, 0, 0, 0.8);
}

.rt-vs-icon-btn svg {
  width: 16px;
  height: 16px;
  flex: none;
}

.rt-vs-icon-btn:focus-visible {
  outline: 2px solid #fff;
  outline-offset: 2px;
}

/* Touch: no hover buttons; everything sits in the ⋯ sheet beside the community. */
.rt-vs-more-btn {
  display: none;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  margin: -6px -8px -6px 0;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--color-neutral-content-weak, #576f76);
  cursor: pointer;
}

.rt-vs-more-btn:active {
  background: var(--color-interactive-pressed, rgba(0, 0, 0, 0.1));
}

/* Touch keeps one control on the media itself, full screen; the rest live in the ⋯ sheet. */
@media (hover: none), (pointer: coarse) {
  .rt-vs-overlay-actions {
    opacity: 1;
    pointer-events: auto;
  }

  .rt-vs-overlay-actions .rt-vs-sim {
    display: none;
  }

  .rt-vs-more-btn {
    display: inline-flex;
  }
}

/* Reddit's tile footer: mt-2xs community row, 16 px icon, 14/21 semibold weak text; then a 2-line 14 px title. */
.rt-vs-sub-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  min-width: 0;
  margin-top: 4px;
}

.rt-vs-sub-link {
  display: flex;
  align-items: center;
  min-width: 0;
  font-size: 14px;
  line-height: 21px;
  font-weight: 600;
  color: var(--color-neutral-content-weak, #5c6c74);
  text-decoration: none;
}

.rt-vs-sub-link .truncate {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rt-vs-sub-link:hover {
  text-decoration: underline;
}

.rt-vs-sub-icon {
  display: inline-flex;
  flex: none;
  width: 16px;
  height: 16px;
  margin-inline-end: 4px;
}

.rt-vs-sub-icon > span {
  display: inline-block;
  width: 100%;
  height: 100%;
  border-radius: 999px;
  overflow: hidden;
}

.rt-vs-sub-avatar {
  display: block;
  width: 100%;
  height: 100%;
  margin: 0;
  object-fit: cover;
}

.rt-vs-title {
  display: -webkit-box;
  margin-top: 4px;
  font-size: 14px;
  line-height: 20px;
  font-weight: 600;
  color: var(--color-neutral-content-strong, #181c1f);
  text-decoration: none;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}

.rt-vs-title:hover {
  text-decoration: underline;
}

/* Reddit's own placeholder row (its shimmer-placeholder bg-shimmer rounded-2 blocks), laid out like the grid. */
.rt-vs-skeleton {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0 16px;
  width: 100%;
  box-sizing: border-box;
  padding: 12px 0 16px;
}

.rt-vs-foot .rt-vs-skeleton {
  padding-top: 0;
}

/* Below the grid: an invisible sentinel, the placeholder row while loading, or one retry line. */
.rt-vs-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 8px 12px;
  min-height: 1px;
  margin: 0;
  font-size: 14px;
  line-height: 20px;
  color: var(--color-neutral-content-weak, #576f76);
}

.rt-vs-foot[data-state="loading"] {
  display: block;
}

.rt-vs-foot[data-state="error"] {
  padding: 8px 0 24px;
}

/* Upload popover on desktop */
.rt-vs-upload-popover {
  position: fixed;
  z-index: 2147483000;
  width: min(340px, calc(100vw - 16px));
  box-sizing: border-box;
  border-radius: 12px;
  background: var(--color-neutral-background, #fff);
  color: var(--color-neutral-content-strong, #181c1f);
  box-shadow:
    0 4px 12px rgba(0, 0, 0, 0.14),
    0 8px 24px rgba(0, 0, 0, 0.24);
  padding: 14px 16px 16px;
  font-family: var(--font-sans, system-ui, sans-serif);
}

.rt-vs-upload-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}

.rt-vs-upload-title {
  font-size: 15px;
  line-height: 20px;
  font-weight: 700;
  margin: 0;
}

.rt-vs-upload-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 999px;
  background: var(--color-secondary-background, #e5ebee);
  color: inherit;
  cursor: pointer;
}

.rt-vs-drop {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 18px 12px;
  border: 1.5px dashed var(--color-neutral-border-medium, #c9d3d8);
  border-radius: 12px;
  background: var(--color-neutral-background-weak, #f6f8f9);
  text-align: center;
  font-size: 13px;
  line-height: 18px;
  color: var(--color-neutral-content-weak, #576f76);
}

.rt-vs-drop[data-dragging="true"] {
  border-color: var(--color-primary-background, #0045ac);
  background: var(--color-secondary-background, #e5ebee);
}

.rt-vs-upload-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 4px;
}

.rt-vs-drop-art {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 48px;
  border-radius: 999px;
  background: var(--color-secondary-background, #e5ebee);
  color: var(--color-neutral-content, #2a3c42);
}

.rt-vs-drop-title {
  font-size: 14px;
  line-height: 20px;
  font-weight: 600;
  color: var(--color-neutral-content-strong, #181c1f);
}

.rt-vs-drop-or {
  font-size: 12px;
  line-height: 16px;
}

.rt-vs-upload-foot {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  margin-top: 12px;
}

.rt-vs-link-btn {
  padding: 0;
  border: 0;
  background: none;
  color: var(--color-primary, #0a449b);
  font: 600 13px / 18px var(--font-sans, inherit);
  cursor: pointer;
}

.rt-vs-link-btn:hover {
  text-decoration: underline;
}

.rt-vs-upload-note {
  font-size: 12px;
  line-height: 16px;
  color: var(--color-neutral-content-weak, #576f76);
}

.rt-vs-controls .rt-vs-lens-btn {
  width: 36px;
  min-width: 36px;
  padding: 0;
  justify-content: center;
}

.rt-vs-upload-err {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 16px;
  color: var(--color-danger-content, #b32424);
}

/* Full-screen media viewer: media as large as the screen allows, a dark top bar with the community, title and the
   result's actions, side arrows on wide screens, swipes on touch. */
html[data-rt-vs-viewer] {
  overflow: hidden !important;
}

dialog.rt-vs-viewer {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100dvh;
  max-width: none;
  max-height: none;
  margin: 0;
  padding: 0;
  border: 0;
  background: #000;
  color: #fff;
  overflow: hidden;
  overscroll-behavior: contain;
  font-family: var(--font-sans, system-ui, sans-serif);
}

dialog.rt-vs-viewer::backdrop {
  background: #000;
}

.rt-vs-viewer-stage {
  position: absolute;
  inset: 64px 0 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 72px 24px;
  box-sizing: border-box;
  touch-action: none;
}

.rt-vs-viewer-img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  user-select: none;
}

.rt-vs-viewer-frame,
.rt-vs-viewer-video {
  position: absolute;
  inset: 0 72px 24px;
  width: calc(100% - 144px);
  height: calc(100% - 24px);
  border: 0;
  background: transparent;
  opacity: 0;
  pointer-events: none;
  transition: opacity 160ms ease;
}

.rt-vs-viewer-stage[data-frame-interaction] .rt-vs-viewer-frame,
.rt-vs-viewer-stage[data-playing="true"] .rt-vs-viewer-frame,
.rt-vs-viewer-stage[data-playing="true"] .rt-vs-viewer-video {
  opacity: 1;
  pointer-events: auto;
}

.rt-vs-viewer-stage[data-playing="true"] .rt-vs-viewer-img {
  visibility: hidden;
}

.rt-vs-viewer-note {
  position: absolute;
  bottom: 40px;
  inset-inline: 0;
  text-align: center;
  font-size: 13px;
  color: rgba(255, 255, 255, 0.8);
  pointer-events: none;
}

.rt-vs-viewer-top {
  position: absolute;
  inset: 0 0 auto;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 64px;
  padding: 8px 12px 8px 20px;
  box-sizing: border-box;
  background: linear-gradient(rgba(0, 0, 0, 0.72), rgba(0, 0, 0, 0));
}

.rt-vs-viewer-who {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.rt-vs-viewer-sub {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  width: fit-content;
  font-size: 12px;
  line-height: 16px;
  font-weight: 600;
  color: rgba(255, 255, 255, 0.78);
  text-decoration: none;
}

.rt-vs-viewer-sub:hover {
  text-decoration: underline;
}

.rt-vs-viewer-title {
  margin: 2px 0 0;
  overflow: hidden;
  font-size: 16px;
  line-height: 22px;
  font-weight: 600;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.rt-vs-viewer-tools {
  display: flex;
  flex: none;
  align-items: center;
  gap: 4px;
}

.rt-vs-viewer-btn,
.rt-vs-viewer-nav {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.12);
  color: #fff;
  cursor: pointer;
}

.rt-vs-viewer-btn:hover,
.rt-vs-viewer-nav:hover {
  background: rgba(255, 255, 255, 0.22);
}

.rt-vs-viewer-btn:focus-visible,
.rt-vs-viewer-nav:focus-visible,
.rt-vs-viewer-open:focus-visible {
  outline: 2px solid #fff;
  outline-offset: 2px;
}

.rt-vs-viewer-open {
  display: inline-flex;
  align-items: center;
  height: 40px;
  margin-inline: 4px;
  padding: 0 16px;
  border: 0;
  border-radius: 999px;
  background: #fff;
  color: #000;
  font: 600 14px / 20px var(--font-sans, inherit);
  cursor: pointer;
}

.rt-vs-viewer-open:hover {
  background: #e5ebee;
}

.rt-vs-viewer-nav {
  position: absolute;
  top: 50%;
  z-index: 2;
  width: 48px;
  height: 48px;
  transform: translateY(-50%);
}

.rt-vs-viewer-nav[hidden] {
  display: none;
}

.rt-vs-viewer-prev {
  inset-inline-start: 12px;
}

.rt-vs-viewer-next {
  inset-inline-end: 12px;
}

.rt-vs-viewer-prev svg {
  transform: rotate(90deg);
}

.rt-vs-viewer-next svg {
  transform: rotate(-90deg);
}

.rt-vs-viewer-count {
  position: absolute;
  bottom: 6px;
  inset-inline: 0;
  z-index: 2;
  text-align: center;
  font-size: 12px;
  line-height: 16px;
  color: rgba(255, 255, 255, 0.6);
  pointer-events: none;
}

/* Previous / Next under the media on phones (hidden on wider screens, where the side arrows show). */
.rt-vs-viewer-bar {
  display: none;
}

/* Phones: full-bleed media; swipes and the bottom bar move between results; the actions stay in the top bar. */
@media (max-width: 767.98px) {
  .rt-vs-viewer-stage {
    inset: 56px 0 64px;
    padding: 0;
  }

  .rt-vs-viewer-frame,
  .rt-vs-viewer-video {
    inset: 0;
    width: 100%;
    height: 100%;
  }

  .rt-vs-viewer-count {
    display: none;
  }

  .rt-vs-viewer-bar:not([hidden]) {
    position: absolute;
    inset: auto 0 0;
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: 64px;
    padding: 0 16px max(12px, env(safe-area-inset-bottom));
    padding-top: 12px;
    box-sizing: border-box;
  }

  .rt-vs-viewer-bar .rt-vs-viewer-btn {
    width: 40px;
    height: 40px;
  }

  .rt-vs-viewer-bar .rt-vs-viewer-btn:disabled {
    opacity: 0.35;
    cursor: default;
  }

  .rt-vs-viewer-bar-prev svg {
    transform: rotate(90deg);
  }

  .rt-vs-viewer-bar-next svg {
    transform: rotate(-90deg);
  }

  .rt-vs-viewer-bar-count {
    font-size: 14px;
    line-height: 20px;
    color: rgba(255, 255, 255, 0.75);
  }

  .rt-vs-viewer-top {
    min-height: 56px;
    padding: 8px 8px 8px 16px;
    gap: 8px;
  }

  .rt-vs-viewer-nav,
  .rt-vs-viewer-btn[aria-label="Download"] {
    display: none;
  }

  .rt-vs-viewer-open {
    height: 36px;
    padding: 0 12px;
  }

  .rt-vs-viewer-btn {
    width: 36px;
    height: 36px;
  }
}

/* Mobile 1:1 parity (<= 767.98px): match Reddit's exact 16px horizontal padding & gap (182px tiles at 412px) */
@media (max-width: 767.98px) {
  .rt-vs-controls {
    padding: 4px 16px 8px;
  }

  .rt-vs-controls .rt-search-inline-filter {
    min-height: 36px;
  }

  .rt-vs-banner {
    margin: 0 16px 12px;
  }

  .rt-vs-related {
    padding: 2px 16px;
    margin-bottom: 10px;
  }

  .rt-vs-masonry {
    gap: 16px;
    padding: 8px 16px 16px;
  }

  .rt-vs-col {
    gap: 16px;
  }

  .rt-vs-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 16px;
    padding: 8px 16px 16px;
  }

  .rt-vs-skeleton {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    padding: 8px 16px 16px;
  }
}

/* Lens on Reddit's own media (opt-in): top left of the picture or player, on hover with a mouse, always on touch. */
[data-rt-lens-host] {
  position: relative;
}

.rt-vs-media-lens {
  position: absolute;
  top: 8px;
  inset-inline-start: 8px;
  z-index: 6;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.6);
  color: #fff;
  cursor: pointer;
  opacity: 0;
  transition:
    opacity 120ms ease,
    background-color 120ms ease;
}

[slot="post-media-container"] > :hover > .rt-vs-media-lens,
.rt-vs-media-lens:focus-visible {
  opacity: 1;
}

.rt-vs-media-lens:hover {
  background: rgba(0, 0, 0, 0.8);
}

.rt-vs-media-lens:focus-visible {
  outline: 2px solid #fff;
  outline-offset: 2px;
}

@media (hover: none), (pointer: coarse) {
  .rt-vs-media-lens {
    opacity: 0.9;
  }
}

.rt-vs-media-lens[data-busy] {
  opacity: 0.6;
  pointer-events: none;
}

/* Where a picture can be searched (reverse-search.js), in the extension's own menu. */
.rt-reverse-menu {
  z-index: 2147482000;
  min-width: 240px;
}

.rt-reverse-lead {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.rt-reverse-lead > svg {
  flex: none;
  width: 20px;
  height: 20px;
}

/* A long list of sites scrolls inside the menu, without a scrollbar of its own. */
.rt-reverse-menu .rt-inline-menu-list {
  max-height: min(60vh, 440px);
  scrollbar-width: none;
}

.rt-reverse-menu .rt-inline-menu-list::-webkit-scrollbar {
  display: none;
}

/* Some of these icons are dark: they always stand on white. */
img.rt-reverse-icon {
  display: block;
  margin: 0;
  flex: none;
  box-sizing: border-box;
  width: 20px;
  height: 20px;
  padding: 1px;
  border-radius: 5px;
  background: #fff;
  object-fit: contain;
}

.rt-reverse-lead {
  flex: none;
}

.rt-reverse-menu .rt-inline-menu-item:focus-visible {
  outline-offset: -2px;
}

/* Touch: a clip can be pressed and held to preview it, so the long press must not select text or open the link menu. */
@media (hover: none) {
  [data-rt-ui="visual-search"] .rt-vs-media {
    -webkit-touch-callout: none;
    -webkit-user-select: none;
    user-select: none;
  }
}

/* Reddit's own Media tab: full screen from a button on the media (top right), on hover with a mouse, always on touch. */
[data-id="search-media-post-unit"]:has(> .rt-vs-native-expand) {
  position: relative;
  isolation: isolate;
}

[data-id="search-media-post-unit"] .rt-vs-native-expand {
  position: absolute;
  top: 8px;
  inset-inline-end: 8px;
  z-index: 6;
  opacity: 0;
  pointer-events: none;
  transition: opacity 120ms ease;
}

[data-id="search-media-post-unit"]:is(:hover, :focus-within) .rt-vs-native-expand,
[data-id="search-media-post-unit"] .rt-vs-native-expand:focus-visible {
  opacity: 1;
  pointer-events: auto;
}

@media (hover: none), (pointer: coarse) {
  [data-id="search-media-post-unit"] .rt-vs-native-expand {
    opacity: 0.9;
    pointer-events: auto;
  }

  /* Responsive single-tap on interactive controls without double-tap zoom delay. */
  .rt-vs-viewer-btn,
  .rt-vs-viewer-nav,
  .rt-vs-viewer-open,
  .rt-vs-controls .rt-search-inline-filter,
  .rt-vs-related-pill,
  .rt-vs-more-btn,
  .rt-vs-icon-btn,
  .rt-vs-header-btn,
  #search-results-page-tab-visual,
  [data-rt-ui="native-media-expand"],
  .rt-vs-media-lens {
    touch-action: manipulation;
  }

  /* Hold to activate preview here too, so the long press must not select text or open the link menu. */
  [data-id="search-media-post-unit"] shreddit-player,
  [data-id="search-media-post-unit"] shreddit-player-2,
  [data-id="search-media-post-unit"] [data-rt-native-video] {
    -webkit-touch-callout: none;
    -webkit-user-select: none;
    user-select: none;
  }
}
`;
  globalThis.RTReverseSearchStyles = `
/* Lens on Reddit's own media (opt-in): top left of the picture or player, on hover with a mouse, always on touch. */
[data-rt-lens-host] {
  position: relative;
}

.rt-vs-media-lens {
  position: absolute;
  top: 8px;
  inset-inline-start: 8px;
  z-index: 6;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.6);
  color: #fff;
  cursor: pointer;
  opacity: 0;
  transition:
    opacity 120ms ease,
    background-color 120ms ease;
}

[slot="post-media-container"] > :hover > .rt-vs-media-lens,
.rt-vs-media-lens:focus-visible {
  opacity: 1;
}

.rt-vs-media-lens:hover {
  background: rgba(0, 0, 0, 0.8);
}

.rt-vs-media-lens:focus-visible {
  outline: 2px solid #fff;
  outline-offset: 2px;
}

@media (hover: none), (pointer: coarse) {
  .rt-vs-media-lens {
    opacity: 0.9;
  }
}

.rt-vs-media-lens[data-busy] {
  opacity: 0.6;
  pointer-events: none;
}

/* Where a picture can be searched (reverse-search.js), in the extension's own menu. */
.rt-reverse-menu {
  z-index: 2147482000;
  min-width: 240px;
}

.rt-reverse-lead {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.rt-reverse-lead > svg {
  flex: none;
  width: 20px;
  height: 20px;
}

/* A long list of sites scrolls inside the menu, without a scrollbar of its own. */
.rt-reverse-menu .rt-inline-menu-list {
  max-height: min(60vh, 440px);
  scrollbar-width: none;
}

.rt-reverse-menu .rt-inline-menu-list::-webkit-scrollbar {
  display: none;
}

/* Some of these icons are dark: they always stand on white. */
img.rt-reverse-icon {
  display: block;
  margin: 0;
  flex: none;
  box-sizing: border-box;
  width: 20px;
  height: 20px;
  padding: 1px;
  border-radius: 5px;
  background: #fff;
  object-fit: contain;
}

.rt-reverse-lead {
  flex: none;
}

.rt-reverse-menu .rt-inline-menu-item:focus-visible {
  outline-offset: -2px;
}

@media (hover: none), (pointer: coarse) {
  .rt-vs-media-lens {
    touch-action: manipulation;
  }
}

/* Quick-mute undo toast */
.rt-mute-toast {
  position: fixed;
  left: 50%;
  bottom: max(20px, env(safe-area-inset-bottom, 0px) + 14px);
  transform: translateX(-50%);
  z-index: 2147483000;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  max-width: calc(100vw - 24px);
  padding: 9px 14px;
  border-radius: 999px;
  background: var(--color-neutral-content-strong, #181c1f);
  color: var(--color-neutral-background, #fff);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.28);
  font: 500 13px / 1.3 var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
}
.rt-mute-toast > span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
@media (max-width: 767.98px) {
  .rt-mute-toast {
    left: 12px;
    right: 12px;
    max-width: none;
    transform: none;
    justify-content: space-between;
    padding: 2px 4px 2px 16px;
    font-size: 13px;
  }
  .rt-mute-toast > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}
`;
})();
