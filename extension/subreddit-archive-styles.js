/* Lazy-adopted styles for Subreddit Archive (adopted via RTCore.adoptStyles when active). */
(() => {
  'use strict';
  globalThis.RTSubredditArchiveStyles = `
/* Subreddit archive (banned/private communities): laid out like a normal subreddit and its search page.
   Cards, chips, menu rows, bottom sheets and glyphs reuse post-discovery.css. */
/* Notice action: content-sized beside Reddit's "Browse Other Communities", same row and 40px height. */
[data-rt-ui="subreddit-archive-action"] {
  display: flex;
  flex: none;
  align-items: center;
  width: auto;
  margin: 0;
}
[data-rt-ui="subreddit-archive-action"] button {
  width: auto;
  white-space: nowrap;
  cursor: pointer;
}

/* Header: Reddit's no-banner masthead (8px gap, 64px band, 88px avatar overlapping it by 36px, 124px total),
   r/name, and the community state where Join would be. Padding, not banner margin, so the gap stays inside. */
.rt-sra-header {
  margin: 0;
  padding-top: 8px;
}
.rt-sra-banner {
  position: relative;
  height: 64px;
  border-radius: 8px;
  overflow: hidden;
  background: var(--color-secondary-background, #e5ebee);
}
.rt-sra-banner-img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center;
}
@media (min-width: 640px) {
  .rt-sra-banner.rt-sra-banner-has-image {
    height: 128px;
  }
}
.rt-sra-header-row {
  position: relative;
  padding: 0 16px;
  margin: 8px 0;
}
.rt-sra-header-content {
  display: flex;
  flex: 1;
  align-items: flex-end;
  justify-content: space-between;
  min-width: 0;
}
.rt-sra-identity {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  min-width: 0;
}
.rt-sra-avatar {
  flex: none;
  width: 88px;
  height: 88px;
  border-radius: 50%;
  overflow: hidden;
  box-sizing: border-box;
  border: 4px solid var(--color-neutral-background, #fff);
  background: var(--color-neutral-background, #fff);
}
.rt-sra-avatar > * {
  width: 100%;
  height: 100%;
}
.rt-sra-icon {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: 50%;
  object-fit: cover;
}
.rt-sra-glyph {
  display: block;
  color: var(--color-neutral-content-weak, #576f76);
}
.rt-sra-name {
  margin: 0;
  font-size: 32px;
  line-height: 36px;
  font-weight: 700;
  overflow-wrap: anywhere;
}
.rt-sra-name:not(.text-neutral-content-strong) {
  color: var(--color-neutral-content-strong, #0f1a1c);
}
.rt-sra-state {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  color: var(--color-neutral-content-weak, #576f76);
}
.rt-sra-state svg {
  width: 16px;
  height: 16px;
  flex: none;
}
@media (min-width: 640px) {
  .rt-sra-header-row {
    top: -36px;
    margin-top: 0;
    margin-bottom: -36px;
  }
}
@media (max-width: 639px) {
  .rt-sra-header {
    padding-top: 0;
  }
  .rt-sra-banner {
    height: 64px;
    border-radius: 0;
  }
  .rt-sra-header-row {
    margin: 12px 0 8px;
    padding: 0 16px;
  }
  .rt-sra-header-content {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }
  .rt-sra-identity {
    align-items: center;
  }
  .rt-sra-avatar {
    width: 40px;
    height: 40px;
    border: 0;
  }
  .rt-sra-name {
    font-size: 18px;
    line-height: 24px;
  }
}

/* Mobile Feed | About tabs (native community tab bar, hidden on desktop where sidebar is visible). */
.rt-sra-mobile-tabs {
  align-items: center;
}
.rt-sra-mobile-tabs[hidden] {
  display: none !important;
}
.rt-sra-mobile-tab {
  min-height: 40px;
  padding-block: 0;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 14px;
  line-height: 20px;
  cursor: pointer;
}
.rt-sra-mobile-tab:not(.bg-secondary-background-selected) {
  background: transparent;
}
.rt-sra-mobile-tab:focus-visible {
  outline: 2px solid var(--color-global-focus, #0079d3);
  outline-offset: -2px;
}
.rt-sra-phone-options[hidden] {
  display: none !important;
}
.rt-sra-phone-options .rt-community-button {
  height: 40px;
  min-height: 40px;
}
.rt-sra-phone-view {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  width: 54px;
  height: 40px;
  margin: 0;
  padding: 0 8px;
  justify-content: center;
}
.rt-sra-header-line {
  display: none;
}
@media (max-width: 639px) {
  .rt-sra-header-line {
    display: block;
    line-height: 18px;
  }
  .rt-sra-title {
    min-height: 60px;
    justify-content: flex-end;
  }
  .rt-sra-identity {
    align-items: flex-end;
  }
  .rt-sra-avatar {
    width: 48px !important;
    height: 48px !important;
  }
  .rt-sra-avatar > * {
    width: 40px !important;
    height: 40px !important;
  }
  .rt-sra-controls {
    display: none;
  }
  .rt-sra-mobile-tabs {
    flex-wrap: nowrap;
  }
  .rt-sra-mobile-tabs > .rt-filter-chips[data-rt-rail] {
    margin: 0 0 0 4px;
    align-self: center;
  }
}
.rt-sra-mobile-about {
  padding: 12px 16px 24px;
}
.rt-sra-mobile-about[hidden] {
  display: none !important;
}
.rt-sra-mobile-about > .rt-sra-sidebar-panel {
  margin-top: 0;
}
@media (min-width: 640px) {
  .rt-sra-mobile-tabs,
  .rt-sra-mobile-about {
    display: none !important;
  }
}

/* Unified Sort & filter + Card/Compact view switcher + filter chips. */
.rt-sra-controls {
  position: relative;
  margin: 12px 0 8px;
}
.rt-sra-control-row {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.rt-sra-control-row > .rt-search-inline-filter {
  margin-inline-start: 0;
}
.rt-sra-view-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 32px;
  padding: 0 10px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--color-secondary-plain, var(--color-neutral-content-weak, #576f76));
  font: 600 12px / 16px var(--font-sans, inherit);
  cursor: pointer;
}
.rt-sra-view-btn:hover,
.rt-sra-view-btn[aria-expanded="true"] {
  background: var(--color-secondary-background-hover, var(--color-neutral-background-hover, #e8edef));
  color: var(--color-neutral-content-strong, #0f1a1c);
}
.rt-sra-view-btn:focus-visible {
  outline: 2px solid var(--color-global-focus, #0079d3);
  outline-offset: 2px;
}
.rt-sra-view-btn svg {
  width: 16px;
  height: 16px;
  flex: none;
}
.rt-sra-control-row > .rt-filter-chips[data-rt-rail] {
  margin: 0 0 0 2px;
}
@media (max-width: 767.98px) {
  .rt-sra-controls {
    margin: 8px 0;
    padding-inline: 16px;
  }
  .rt-sra-feed-options,
  .rt-sra-view-btn {
    min-height: 40px;
    height: 40px;
    padding-inline: 12px;
  }
}
/* Stacked label + muted subtitle in desktop popover rows (prevents horizontal overflow at 272px). */
.rt-sra-opt-copy {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 1px;
}
.rt-sra-opt-label {
  font-size: 14px;
  line-height: 18px;
  color: var(--color-neutral-content-strong, #0f1a1c);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rt-sra-opt-sub {
  font-size: 12px;
  line-height: 16px;
  color: var(--color-neutral-content-weak, #576f76);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rt-sra-view-menu {
  width: 184px;
  min-width: 160px;
  border-radius: 16px;
  padding-block: 8px;
}
.rt-sra-view-menu .rt-menu-row {
  min-height: 40px;
}
/* Inline date picker inside mobile RTFeedSheet panel. */
.rt-sra-sheet-picker {
  display: block;
  width: 100%;
}
/* Desktop dropdown button used by thread comment Sort by toolbar. */
.rt-sra-dropdown {
  position: relative;
}
.rt-sra-dropdown-button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 32px;
  padding: 0 10px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--color-neutral-content-weak, #576f76);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  line-height: 16px;
  cursor: pointer;
}
.rt-sra-dropdown-button:hover,
.rt-sra-dropdown-button[aria-expanded="true"] {
  background: var(--color-neutral-background-hover, #e8edef);
  color: var(--color-neutral-content-strong, #0f1a1c);
}
.rt-sra-dropdown-button:focus-visible {
  outline: 2px solid var(--color-neutral-content-weak, #576f76);
  outline-offset: 1px;
}
.rt-sra-dropdown-button svg {
  width: 16px;
  height: 16px;
  flex: none;
}
.rt-sra-menu {
  position: absolute;
  top: 100%;
  left: 0;
  z-index: 1000;
  min-width: 200px;
  max-height: min(480px, calc(100dvh - 180px));
  overflow-y: auto;
  overscroll-behavior: contain;
  margin-top: 4px;
  padding: 8px 0;
  border-radius: 16px;
  background: var(--color-neutral-background, #fff);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);
  border: 1px solid var(--color-neutral-border-weak, #e5e8eb);
  scrollbar-width: none;
}
.rt-sra-menu::-webkit-scrollbar {
  display: none;
}
.rt-sra-menu[hidden] {
  display: none !important;
}
.rt-sra-menu.rt-sra-sheet {
  position: fixed;
  left: 0;
  right: 0;
  top: auto;
  bottom: 0;
  margin: 0;
  width: 100%;
  max-height: min(65dvh, 480px);
  border-radius: 16px 16px 0 0;
  padding: 8px 0 max(12px, env(safe-area-inset-bottom));
  z-index: 1001;
}
.rt-sra-menu.rt-sra-sheet [data-rt-ui="filter-option"] {
  min-height: 44px;
  padding-block: 6px;
}
.rt-sra-sheet-scrim {
  position: fixed;
  inset: 0;
  z-index: 1000;
  background: rgba(0, 0, 0, 0.6);
}

/* Sidebar: Reddit's community card. In search it fills Reddit's own sidebar slot. */
.rt-sra-sidebar-panel {
  margin-top: 16px;
  padding: 16px;
  border-radius: 16px;
  background: var(--color-neutral-background-weak, #f6f8f9);
}
.rt-sra-about-title {
  margin: 0;
  font-size: 16px;
  line-height: 20px;
  font-weight: 700;
  color: var(--color-neutral-content-strong, #0f1a1c);
}
.rt-sra-about-text {
  margin: 4px 0 0;
  font-size: 14px;
  line-height: 20px;
  color: var(--color-neutral-content-weak, #576f76);
  overflow-wrap: anywhere;
}
.rt-sra-facts {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 12px 0 0;
  padding: 0;
  list-style: none;
}
.rt-sra-fact {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  color: var(--color-neutral-content-weak, #576f76);
}
.rt-sra-fact svg {
  width: 16px;
  height: 16px;
  flex: none;
}
.rt-sra-stats {
  display: flex;
  gap: 32px;
  margin: 12px 0 0;
}
.rt-sra-stats dd {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--color-neutral-content-strong, #0f1a1c);
}
.rt-sra-stats dt {
  font-size: 12px;
  color: var(--color-neutral-content-weak, #576f76);
}
.rt-sra-about-note {
  margin: 12px 0 0;
  padding-top: 12px;
  border-top: 1px solid var(--color-neutral-border-weak, #e5e8eb);
  font-size: 12px;
  line-height: 16px;
  color: var(--color-neutral-content-weak, #576f76);
}
.rt-sra-about-note a {
  color: inherit;
  text-decoration: underline;
}

/* Feed sidebar: Reddit's community sidebar (one rounded column, sections split by rules,
   12px/600 uppercase section headers, 14px body, 12px captions). */
.rt-sra-sidebar {
  padding: 0;
}
.rt-sra-sidebar-section {
  padding: 16px;
}
.rt-sra-sidebar .rt-sra-about-title {
  font-size: 14px;
  line-height: 20px;
  font-weight: 700;
  color: var(--color-neutral-content, #2a3c42);
}
.rt-sra-sidebar .rt-sra-fact {
  font-size: 12px;
  line-height: 18px;
}
.rt-sra-sidebar .rt-sra-stats dd {
  font-size: 14px;
  line-height: 16px;
}
.rt-sra-sidebar-rule {
  margin: 0 16px;
  border: 0;
  border-top: 1px solid var(--color-neutral-border-weak, #e5ebee);
}
.rt-sra-sidebar-heading {
  margin: 0 0 12px;
  font-size: 12px;
  line-height: 16px;
  font-weight: 600;
  letter-spacing: 0;
  text-transform: uppercase;
  color: var(--color-neutral-content-weak, #576f76);
}
.rt-sra-sidebar-text {
  margin: 0 0 8px;
  font-size: 14px;
  line-height: 20px;
  color: var(--color-neutral-content-weak, #576f76);
  overflow-wrap: anywhere;
}
.rt-sra-sidebar-text:last-child {
  margin-bottom: 0;
}
.rt-sra-sidebar-text a,
.rt-sra-sidebar-note a {
  color: var(--color-primary-plain, #0a449b);
  text-decoration: underline;
}
.rt-sra-sidebar-stats {
  display: flex;
  gap: 16px;
  margin: 0;
}
.rt-sra-sidebar-stat {
  flex: 1 1 0;
  min-width: 0;
}
.rt-sra-sidebar-stats dd {
  margin: 0;
  font-size: 14px;
  line-height: 16px;
  font-weight: 700;
  color: var(--color-neutral-content-strong, #0f1a1c);
}
.rt-sra-sidebar-stats dt {
  font-size: 12px;
  line-height: 18px;
  color: var(--color-neutral-content-weak, #576f76);
}
.rt-sra-sidebar-fact {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 12px 0 0;
  font-size: 12px;
  line-height: 18px;
  color: var(--color-neutral-content-weak, #576f76);
}
.rt-sra-sidebar-fact svg {
  width: 16px;
  height: 16px;
  flex: none;
}
.rt-sra-sidebar-note {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 16px;
  color: var(--color-neutral-content-weak, #576f76);
}
.rt-sra-posters {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.rt-sra-poster {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 4px 16px;
  margin: 0 -16px;
  border-radius: 8px;
  text-decoration: none;
}
.rt-sra-poster:hover {
  background: var(--color-neutral-background-hover, #e8edef);
}
.rt-sra-poster:focus-visible {
  outline: 2px solid var(--color-neutral-content-weak, #576f76);
  outline-offset: -2px;
}
.rt-sra-poster-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.rt-sra-poster-name {
  overflow: hidden;
  font-size: 14px;
  line-height: 16px;
  color: var(--color-neutral-content, #2a3c42);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rt-sra-poster-count {
  font-size: 12px;
  line-height: 16px;
  color: var(--color-neutral-content-weak, #576f76);
}
.rt-sra-legal-links {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
}
.rt-sra-legal-links a {
  font-size: 12px;
  line-height: 16px;
  color: var(--color-neutral-content-weak, #576f76);
  text-decoration: none;
}
.rt-sra-legal-links a:hover {
  text-decoration: underline;
}
.rt-sra-legal-copy {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 16px;
  color: var(--color-neutral-content-weak, #576f76);
}

/* Logged-out left-nav fallback: clean Reddit sidebar rows without raw Retry noise. */
.rt-sra-nav-link {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 40px;
  padding: 0 16px;
  border-radius: 8px;
  color: var(--color-neutral-content-strong, #0f1a1c);
  font-size: 14px;
  line-height: 20px;
  font-weight: 400;
  text-decoration: none;
}
.rt-sra-nav-link:hover {
  background: var(--color-neutral-background-hover, #e8edef);
  text-decoration: none;
}
.rt-sra-nav-link:focus-visible {
  outline: 2px solid var(--color-global-focus, #0079d3);
  outline-offset: -2px;
}
.rt-sra-nav-link svg {
  width: 20px;
  height: 20px;
  flex: none;
  color: var(--color-neutral-content, #2a3c42);
}

/* Search results: Reddit's search-row look (post and comment units). */
.rt-sra-search-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 8px 16px 4px;
  min-width: 0;
}
.rt-sra-search-controls > .rt-search-inline-filter {
  margin-inline-start: 0;
  gap: 4px;
}
.rt-sra-search-controls [hidden] {
  display: none !important;
}
.rt-sra-search-controls > .rt-filter-chips {
  margin-top: 4px;
  margin-bottom: 0;
}
@media (max-width: 767.98px) {
  .rt-sra-search-controls > .rt-search-inline-filter {
    min-height: 36px;
    height: 36px;
  }
}
.rt-sra-search-note {
  margin: 8px 16px 0;
  font-size: 12px;
  line-height: 16px;
  color: var(--color-neutral-content-weak, #576f76);
}
.rt-sra-search-note[hidden] {
  display: none;
}
.rt-sra-error-text {
  color: var(--color-danger-content, #b8001b);
}
.rt-sra-unit {
  position: relative;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  margin: 4px 0;
  padding: 16px;
  border-radius: 16px;
}
.rt-sra-unit:hover {
  background: var(--color-neutral-background-hover, #e8edef);
}
.rt-sra-unit-cover {
  position: absolute;
  inset: 0;
  border-radius: inherit;
}
.rt-sra-unit-body {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  width: 100%;
  min-width: 0;
  pointer-events: none;
}
.rt-sra-unit-body a,
.rt-sra-unit-body faceplate-timeago {
  pointer-events: auto;
}
.rt-sra-unit-credit {
  display: flex;
  align-items: center;
  min-width: 0;
  max-width: 100%;
  margin-bottom: 8px;
  font-size: 12px;
  color: var(--color-neutral-content-weak, #576f76);
  white-space: nowrap;
}
.rt-sra-unit-community,
.rt-sra-unit-author {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  font-weight: 600;
  color: var(--color-neutral-content-weak, #576f76);
  text-decoration: none;
}
.rt-sra-unit-community:hover,
.rt-sra-unit-author:hover {
  text-decoration: underline;
}
.rt-sra-unit-icon {
  display: inline-flex;
  flex: none;
  width: 24px;
  height: 24px;
  margin-inline-end: 8px;
  border-radius: 50%;
  overflow: hidden;
}
.rt-sra-unit-icon > * {
  width: 100%;
  height: 100%;
}
.rt-sra-unit-title {
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  margin-bottom: 8px;
  font-size: 16px;
  line-height: 22px;
  font-weight: 600;
  color: var(--color-neutral-content-strong, #0f1a1c);
  text-decoration: none;
}
.rt-sra-unit-title:visited {
  color: var(--color-neutral-content-weak, #576f76);
}
@media (min-width: 640px) {
  .rt-sra-unit-title {
    font-size: 18px;
    line-height: 24px;
  }
}
.rt-sra-unit-counts {
  margin: 0;
  font-size: 12px;
  color: var(--color-neutral-content-weak, #576f76);
}
.rt-sra-unit-thumb {
  position: relative;
  flex: none;
  width: 112px;
  height: 84px;
  border-radius: 12px;
  overflow: hidden;
  background: var(--color-neutral-background-weak, #f6f8f9);
  pointer-events: none;
}
.rt-sra-unit-thumb img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.rt-sra-unit-thread {
  margin: 0 0 8px;
  font-size: 16px;
  line-height: 22px;
  font-weight: 600;
  color: var(--color-neutral-content, #2a3c42);
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.rt-sra-comment-box {
  position: relative;
  width: 100%;
  box-sizing: border-box;
  margin-bottom: 8px;
  padding: 16px;
  border-radius: 16px;
  background: var(--color-neutral-background-weak, #f6f8f9);
}
.rt-sra-comment-box .rt-sra-unit-credit {
  margin-bottom: 4px;
}
.rt-sra-comment-link {
  position: absolute;
  inset: 0;
  border-radius: inherit;
}
.rt-sra-comment-text {
  position: relative;
  max-height: 260px;
  overflow: hidden;
  font-size: 14px;
  line-height: 20px;
  color: var(--color-neutral-content-strong, #0f1a1c);
  pointer-events: none;
  overflow-wrap: anywhere;
}
.rt-sra-comment-text p {
  margin: 0 0 8px;
}
.rt-sra-thread-link {
  position: relative;
  margin-bottom: 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--color-primary-plain, #0a449b);
  text-decoration: none;
}
.rt-sra-thread-link:hover {
  text-decoration: underline;
}
.rt-sra-result-rule {
  margin: 0 16px;
  border: 0;
  border-bottom: 1px solid var(--color-neutral-border-weak, #e5e8eb);
}
.rt-sra-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 32px 16px;
  text-align: center;
}
.rt-sra-empty-title {
  margin-bottom: 4px;
  font-size: 18px;
  font-weight: 700;
  color: var(--color-neutral-content-strong, #0f1a1c);
}
.rt-sra-empty-text {
  font-size: 16px;
  color: var(--color-neutral-content-weak, #576f76);
}

/* Shared footer: status, errors, paging. */
.rt-sra-note,
.rt-sra-searched,
.rt-sra-error {
  margin: 8px 16px;
  font-size: 12px;
  color: var(--color-neutral-content-weak, #576f76);
}
.rt-sra-error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.rt-sra-foot {
  padding: 8px 0 24px;
}
.rt-sra-foot > .button {
  margin: 8px 16px;
}
.rt-sra-sentinel {
  height: 1px;
}
/* The list keeps the reader in place itself; the browser must not anchor on the loader below it instead,
   or new posts push the loader down and the page follows it past them. */
.rt-sra-foot,
.rt-sra-sentinel {
  overflow-anchor: none;
}
.rt-sra-loading {
  display: block;
  min-height: 112px;
}

/* Native comment components own the thread layout. */
.rt-sra-thread-comments {
  margin: 28px 0 16px;
}
/* A mobile post detail has a compact header and text gutters. Its media still spans the full post width. */
@media (max-width: 639px) {
  shreddit-app:has(.rt-sra-post-page) {
    --shreddit-header-height: 48px !important;
    --page-y-padding: 48px !important;
  }
  .rt-sra-post-page .rt-sra-thread-post {
    padding-block-start: 0;
  }
  .rt-sra-post-page
    .rt-sra-thread-post
    > :is(
      [slot="credit-bar"],
      [slot="ssr-post-content-header"],
      [slot="title"],
      [slot="post-flair"],
      [slot="text-body"],
      .rt-sra-action-row
    ),
  .rt-sra-post-page .rt-sra-thread-comments,
  .rt-sra-post-page > .rt-sra-foot {
    padding-inline: 16px;
  }
  .rt-sra-post-page .rt-sra-thread-post > [slot="credit-bar"] {
    align-items: center;
    min-height: 44px;
    padding-block: 0;
  }
  .rt-sra-post-page .rt-sra-thread-credit-start {
    flex-wrap: nowrap;
    min-height: 36px;
    padding-inline-end: 8px;
  }
  .rt-sra-post-page [data-rt-credit-right] {
    flex: none;
  }
  .rt-sra-post-page .rt-sra-thread-credit-start .rt-sra-back {
    display: none;
  }
  .rt-sra-post-page .rt-sra-thread-title {
    margin-block-end: 0;
  }
  .rt-sra-post-page .rt-sra-thread-post > .rt-archive-flair {
    margin-block: 4px 0;
    line-height: 1;
  }
  .rt-sra-post-page .rt-sra-thread-post .rt-archive-flair-pill {
    margin-block: 0;
    top: auto;
    vertical-align: top;
  }
  .rt-sra-post-page .rt-sra-thread-post > [slot="post-media-container"] {
    --rt-archive-media-max-height: min(
      100vw,
      max(300px, calc(100vh - (var(--shreddit-header-height, 48px) + 250px)))
    );
    margin-block-start: 8px;
    border-radius: 0;
  }
  .rt-sra-post-page [slot="post-media-container"] .rt-archived-media {
    margin-block: 0;
    border-radius: 0;
  }
  .rt-sra-post-page [slot="post-media-container"] .rt-archive-media-group > * + * {
    margin-block-start: 8px;
  }
  .rt-sra-post-page .rt-sra-action-row {
    box-sizing: border-box;
    min-height: 48px;
    padding-block: 8px;
    gap: 12px;
  }
  .rt-sra-post-page .rt-sra-share {
    min-width: 42px;
    justify-content: center;
  }
  .rt-sra-post-page .rt-sra-share:not([data-rt-link-copied]) .rt-sra-share-label,
  .rt-sra-post-page shreddit-comment-share-button::part(share-button-content) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .rt-sra-post-page shreddit-comment-share-button::part(share-button-leading-icon) {
    margin-inline-end: 0;
  }
  .rt-sra-post-page .rt-sra-thread-comments:not([hidden]) {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .rt-sra-post-page .rt-sra-thread-comment > .rt-sra-comment-avatar {
    width: 24px;
    height: 28px;
  }
  .rt-sra-post-page .rt-sra-comment-avatar img.rt-avatar-img {
    width: 24px !important;
    height: 24px !important;
    max-width: 24px;
    max-height: 24px;
    margin: 0;
  }
}
.rt-sra-thread-comment {
  display: block;
  min-width: 0;
  color: var(--color-neutral-content-strong, #0f1a1c);
}
/* Reddit's comment summary row is 36px: avatar centred in it over the threadline, author line filling the rest. */
.rt-sra-thread-comment > .rt-sra-comment-avatar {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 36px;
  flex: none;
}
.rt-sra-thread-comment > .rt-sra-comment-avatar > a,
.rt-sra-thread-comment > .rt-sra-comment-avatar > .rt-sra-avatar-wrap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin: 0;
  line-height: 0;
}
.rt-sra-thread-comment > .rt-sra-comment-avatar img.rt-avatar-img {
  margin: 0;
}
.rt-sra-thread-comment > [slot="commentMeta"] {
  flex: 1 1 auto;
}
.rt-sra-thread-comment > [slot="actionRow"] {
  min-height: 32px;
}
/* Native comment badges (OP, MOD, ADMIN, Pinned, Edited) and author flair pills. */
.rt-sra-comment-meta-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 4px;
  min-width: 0;
}
.rt-sra-badge {
  display: inline-flex;
  align-items: center;
  font-size: 12px;
  line-height: 16px;
  font-weight: 700;
  letter-spacing: 0.01em;
  white-space: nowrap;
}
.rt-sra-badge-op {
  color: var(--color-primary-plain, #0a449b);
}
.rt-sra-badge-mod {
  color: var(--color-success-content, #008a10);
}
.rt-sra-badge-admin {
  color: var(--color-danger-content, #d93900);
}
.rt-sra-badge-pinned {
  padding: 0 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--color-success-content, #008a10) 14%, transparent);
  color: var(--color-success-content, #008a10);
  font-size: 11px;
  font-weight: 600;
}
.rt-sra-author-flair {
  display: inline-block;
  max-width: 200px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--color-tone-4, #e4e4e4);
  color: var(--color-secondary, #031722);
  font-size: 11px;
  line-height: 16px;
  font-weight: 400;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rt-sra-author-flair.text-global-white {
  color: #fff;
}
.rt-sra-author-flair.text-global-black {
  color: #0f1a1c;
}
.rt-sra-edited {
  white-space: nowrap;
}
/* A permalinked comment: Reddit's comment component paints the highlight from is-highlighted/highlight-variant;
   its slot-config template lacks the 16px strip Reddit draws left of the row (under the avatar), added here. */
.rt-sra-thread-comment.rt-sra-highlighted > [slot="commentMeta"],
.rt-sra-thread-comment.rt-sra-highlighted > [slot="comment"],
.rt-sra-thread-comment.rt-sra-highlighted > [slot="actionRow"] {
  --rt-hl: var(--color-neutral-background-highlighted-strong, #fff9e0);
  background-color: var(--rt-hl);
  box-shadow: -16px 0 0 0 var(--rt-hl);
  border-radius: 0;
}
.rt-sra-thread-comment.rt-sra-highlighted > [slot="commentMeta"] {
  box-shadow:
    -16px 0 0 0 var(--rt-hl),
    -16px -2px 0 0 var(--rt-hl);
  border-top-left-radius: 8px;
}
.rt-sra-thread-comment.rt-sra-highlighted > [slot="actionRow"] {
  box-shadow:
    -16px 0 0 0 var(--rt-hl),
    -16px 4px 0 0 var(--rt-hl);
  border-bottom-left-radius: 8px;
}
.rt-sra-thread-comment.rt-sra-highlighted > [slot="commentAvatar"] {
  position: relative;
  z-index: 1;
}

/* Archive feed: native subreddit feed separators between cards (Reddit uses an <hr> per article). */
[data-rt-archive-feed] > .rt-native-card + .rt-native-card {
  border-top: 1px solid var(--color-neutral-border-weak, #e5ebee);
}
/* Compact feed view fallback when view-type="compactView" is active. */
[data-rt-archive-feed][data-rt-view-type="compactView"]
  shreddit-post[view-type="compactView"]
  > [slot="text-body"] {
  display: none;
}
[data-rt-archive-feed][data-rt-view-type="compactView"]
  shreddit-post[view-type="compactView"]
  > [slot="post-media-container"] {
  max-width: 120px;
  max-height: 90px;
  overflow: hidden;
  border-radius: 8px;
}
/* Read-only overflow ("...") and post-page Back controls, sized like Reddit's icon buttons. */
.rt-archive-overflow,
.rt-sra-back {
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--color-neutral-content, #2a3c42);
  border-radius: 999px;
}
.rt-archive-overflow:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}
.rt-sra-back {
  cursor: pointer;
  background: var(--color-secondary-background, #e5ebee);
}
.rt-sra-back:hover {
  background: var(--color-secondary-background-hover, #d5dde1);
}
.rt-sra-thread-title {
  font-weight: 600;
  color: var(--color-neutral-content-strong, #0f1a1c);
}
/* Read-only post action row (used when Reddit's post component isn't loaded on the page). */
.rt-sra-action-row {
  padding: 4px 0 8px;
}
.rt-sra-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border: 0;
  border-radius: 999px;
  background: var(--color-secondary-background, #e5ebee);
  color: var(--color-neutral-content, #2a3c42);
  font: 600 12px / 16px var(--font-sans, inherit);
}
.rt-sra-vote-pill {
  padding: 0 4px;
  gap: 2px;
}
.rt-sra-vote {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: inherit;
  cursor: not-allowed;
  opacity: 0.55;
}
.rt-sra-share {
  cursor: pointer;
}
.rt-sra-share:hover {
  background: var(--color-secondary-background-hover, #d5dde1);
}

/* ---- Archive search: parity with Reddit's community search page ------------------------------------------
   Stable results width across tab switches, native post/comment unit metrics, media tile grid, and
   Reddit's sort menu rows the archive cannot rank. */
.rt-sra-results {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
}
.rt-sra-result-list {
  width: 100%;
  min-width: 0;
}
/* Post units: 120x90 thumbnail with an 8px radius, top-aligned beside the credit row like native. */
.rt-sra-unit[data-testid="search-post-unit"] {
  align-items: flex-start;
}
.rt-sra-unit-thumb {
  width: 120px;
  height: 90px;
  margin-top: 4px;
  border-radius: 8px;
}
.rt-sra-unit-thumb img {
  object-fit: cover;
  object-position: center;
}
.rt-sra-unit-credit time {
  color: inherit;
}
/* Comment units: 24px default avatar beside the plain username (clickable above the comment's cover link). */
.rt-sra-comment-box .rt-sra-unit-credit {
  position: relative;
  z-index: 1;
}
.rt-sra-comment-author {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 12px;
  font-weight: 400;
  color: var(--color-neutral-content-strong, #0f1a1c);
  text-decoration: none;
}
a.rt-sra-comment-author {
  pointer-events: auto;
}
a.rt-sra-comment-author:hover {
  text-decoration: underline;
}
.rt-sra-comment-author img {
  flex: none;
  width: 24px;
  height: 24px;
  border-radius: 50%;
}
/* Media tab: Reddit's grid of image tiles, thumbnail first. */
.rt-sra-media-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(176px, 1fr));
  gap: 8px;
  padding: 8px 12px;
}
.rt-sra-tile {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 4px;
  border-radius: 12px;
  color: inherit;
  text-decoration: none;
}
.rt-sra-tile:hover {
  background: var(--color-neutral-background-hover, #e8edef);
}
.rt-sra-tile:focus-visible {
  outline: 2px solid var(--color-neutral-content-weak, #576f76);
  outline-offset: 1px;
}
.rt-sra-tile-media {
  position: relative;
  aspect-ratio: 1 / 1;
  border-radius: 8px;
  overflow: hidden;
  background: var(--color-neutral-background-weak, #f6f8f9);
}
.rt-sra-tile-media img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.rt-sra-tile-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 100%;
  font-size: 12px;
  font-weight: 600;
  color: var(--color-neutral-content-weak, #576f76);
}
.rt-sra-tile-reveal {
  height: 28px;
  padding: 0 10px;
  border: 0;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.65);
  color: #fff;
  font: 600 11px / 16px var(--font-sans, inherit);
  cursor: pointer;
}
.rt-sra-tile-reveal:hover {
  background: rgba(0, 0, 0, 0.85);
}
.rt-sra-tile-badge {
  position: absolute;
  top: 8px;
  right: 8px;
  display: inline-flex;
  padding: 4px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.6);
  color: #fff;
}
.rt-sra-tile-title {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  margin-top: 8px;
  font-size: 14px;
  line-height: 20px;
  font-weight: 600;
  color: var(--color-neutral-content-strong, #0f1a1c);
  overflow-wrap: anywhere;
}
.rt-sra-tile-meta {
  display: flex;
  align-items: center;
  margin-top: 2px;
  font-size: 12px;
  color: var(--color-neutral-content-weak, #576f76);
}
/* Reddit's own sort menu: rows the archive cannot rank are shown unavailable. */
[data-rt-archive-unranked] {
  opacity: 0.5;
  cursor: not-allowed;
}
/* ---- Loading, paging and feed states (feed and post page) ----------------------------------------
   One Snoo halo per loading group (Reddit's shreddit-loading draws logo, halo and animation). While
   that element is undefined, a plain orange halo with the same 1.5 s scale-out stands in. */
.rt-sra-halo-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 112px;
}
.rt-sra-halo {
  width: 100%;
}
.rt-sra-halo:not(:defined) {
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  width: 64px;
  height: 192px;
}
.rt-sra-halo:not(:defined)::before {
  content: "";
  position: absolute;
  width: 64px;
  height: 64px;
  border-radius: 50%;
  background: var(--color-brand-background, #ff4500);
  opacity: 0.75;
  animation: rt-sra-halo 1.5s ease-in-out infinite;
}
@keyframes rt-sra-halo {
  0% {
    transform: scale(1);
    opacity: 0.75;
  }
  100% {
    transform: scale(1.5);
    opacity: 0;
  }
}
/* Only nested replies use the inline spinner. Top-level continuation keeps the page halo. */
.rt-sra-spinner {
  flex: none;
  width: 16px;
  height: 16px;
  color: currentColor;
}

@keyframes rt-sra-spin {
  to {
    transform: rotate(1turn);
  }
}
.rt-sra-more-replies[aria-busy="true"] {
  cursor: progress;
}
@media (prefers-reduced-motion: reduce) {
  .rt-sra-halo:not(:defined)::before {
    animation: none;
    transform: scale(0.6);
    opacity: 0.35;
  }
  .rt-sra-spinner:not(:defined) {
    animation-duration: 3s;
  }
}
.rt-sra-scan-note {
  text-align: center;
}
/* A collapsed archived comment hides its replies (they otherwise overlap the next sibling). */
.rt-sra-thread-comment[collapsed] > [slot^="children"] {
  display: none !important;
}

/* Reddit's "N more replies" control and its small spinning "load" icon. */
.rt-sra-more-replies {
  background: transparent;
  border: 0;
  cursor: pointer;
  color: var(--color-tone-2, #486b91);
  font: 400 14px / 20px var(--font-sans, system-ui, sans-serif);
  text-align: start;
  min-height: 32px;
  gap: 8px;
  padding: 4px 8px;
}
.rt-sra-more-replies .rt-sra-more-icon {
  display: flex;
  align-items: center;
  flex: none;
  margin: 0;
  color: var(--color-neutral-content-strong, #0f1a1c);
}
svg.rt-sra-spinner {
  animation: rt-sra-spin 1s linear infinite;
}
@media (prefers-reduced-motion: reduce) {
  svg.rt-sra-spinner {
    animation-duration: 3s;
  }
}

/* Hide only a held community notice, including any native modal backdrop. Native live pages remain visible. */
guard-community-modal[data-rt-subreddit-hold] {
  display: none !important;
}
/* Loaded archive content remains painted during scroll and native custom-element updates,
   except when smooth-scroll.js marks off-screen desktop cards with data-rt-skip. */
[data-rt-archive-feed],
[data-rt-archive-feed] > .rt-native-card:not([data-rt-skip]) {
  content-visibility: visible;
  contain: none;
}
[data-rt-ui="archive-subreddit"] {
  background: var(--color-neutral-background, #fff);
}

.rt-sra-halo-fallback {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 64px;
  height: 64px;
  color: var(--color-neutral-content-strong, #0f1a1c);
}
.rt-sra-halo:defined > .rt-sra-halo-fallback {
  display: none;
}
.rt-sra-halo-fallback svg {
  width: 48px;
  height: 48px;
}

/* Own the sticky geometry even before Reddit's responsive utility CSS finishes loading.
   Grid items must start at their intrinsic height rather than stretch with a long post/thread. */
@media (min-width: 640px) {
  [data-rt-ui="archive-subreddit"] > .subgrid-container .rt-sra-sidebar-rail {
    position: sticky;
    top: var(--shreddit-header-height, 56px);
    align-self: start;
    height: fit-content;
    max-height: calc(100dvh - var(--shreddit-header-height, 56px));
    overflow-y: auto;
    overflow-x: hidden;
    overscroll-behavior: contain;
  }
}

/* Archive card author row: avatar and name share one 24px line, centred like Reddit's credit bar. */
.rt-archive-author {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  line-height: 24px;
}
.rt-archive-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 24px;
  height: 24px;
}
.rt-archive-avatar > img {
  display: block;
  width: 24px;
  height: 24px;
  margin: 0;
  border-radius: 999px;
  object-fit: cover;
}
.rt-archive-author > a {
  display: inline-flex;
  align-items: center;
  height: 24px;
  line-height: 24px;
}
.rt-archive-avatar-lg,
.rt-archive-avatar-lg > img {
  width: 32px;
  height: 32px;
}

/* Reddit's NSFW / Spoiler tags and blur-to-reveal. */
/* Reddit's content tags row (above the title) and flair pill (below it). */
.rt-archive-content-header {
  height: 24px;
}
.rt-archive-tag {
  font-size: 12px;
  line-height: 16px;
  font-weight: 400;
  gap: 2px;
}
.rt-archive-tag-nsfw {
  color: var(--color-tags-nsfw-content, #b2007f);
}
.rt-archive-tag-spoiler {
  color: var(--color-neutral-content-strong, #0f1a1c);
  font-weight: 600;
}
.rt-archive-flair {
  display: block;
}
.rt-archive-flair-pill {
  background: var(--color-tone-4, #e4e4e4);
  color: var(--color-secondary, #031722);
  padding: 0 6px;
  border-radius: 20px;
  font-size: 12px;
  line-height: 16px;
  margin: 4px 0 12px;
}
.rt-archive-flair-pill[data-rt-flair] {
  cursor: pointer;
}
.rt-archive-flair-pill[data-rt-flair]:hover {
  filter: brightness(0.94);
}
/* Reddit's blurred media: black backdrop, 40px blur, 60% scrim, reveal pill on top. */
.rt-sensitive {
  border-radius: 16px;
}
.rt-sensitive-media {
  background: #000;
  isolation: isolate;
}
.rt-sensitive > .rt-sensitive-content {
  filter: blur(40px);
  pointer-events: none;
  user-select: none;
}
.rt-sensitive-media:not(.rt-revealed)::after {
  content: "";
  position: absolute;
  inset: 0;
  z-index: 3;
  background: var(--color-scrim, rgba(0, 0, 0, 0.6));
  pointer-events: none;
}
.rt-sensitive:not(.rt-revealed) {
  cursor: pointer;
}
.rt-sensitive.rt-revealed > .rt-sensitive-content {
  filter: none;
  pointer-events: auto;
  user-select: auto;
}
.rt-sensitive-reveal {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  z-index: 4;
  height: 32px;
  padding: 0 9px;
  border: 0;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.6);
  color: #fff;
  font: 600 12px / 16px var(--font-sans, inherit);
  white-space: nowrap;
  cursor: pointer;
}
.rt-sensitive-reveal:hover {
  background: rgba(0, 0, 0, 0.8);
}
[slot="text-body"].rt-sensitive-content {
  min-height: 48px;
}

/* Compact Retry pill (Reddit's small button metrics) and the automatic-retry status line. */
.rt-sra-error .rt-sra-retry {
  display: inline-flex;
  align-items: center;
  height: 32px;
  min-height: 0;
  padding: 0 12px;
  font-size: 12px;
  line-height: 16px;
}
.rt-sra-error svg.rt-sra-spinner {
  flex: none;
}

/* Avatars are always square-cropped circles (real profile pictures can be any shape). */
img.rt-avatar-img {
  display: block;
  flex: none;
  aspect-ratio: 1 / 1;
  object-fit: cover;
  border-radius: 999px;
}
img.rt-avatar-deleted {
  background: linear-gradient(0deg, #97afbc, #fff 75%);
  object-fit: contain;
  object-position: bottom;
}

.rt-archive-inline-media {
  display: flex;
  justify-content: center;
  margin: 8px 0;
}

/* Reddit's comment toolbar and comment search (pdp-comment-search-input), in Reddit's own classes. These rules
   only cover what Reddit's page stylesheet may lack outside its shadow roots; sizes are Reddit's measured values. */
.rt-sra-comment-toolbar [hidden] {
  display: none !important;
}
.rt-sra-comment-toolbar faceplate-screen-reader-content,
.rt-sra-comment-results faceplate-screen-reader-content {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
  border: 0;
}
.rt-sra-cs {
  flex: 1 1 0%;
  min-width: 0;
  height: 40px;
}
.rt-sra-cs-button,
.rt-sra-cs-cancel {
  padding: 0 11px;
}
.rt-sra-comment-sort button.rt-sra-dropdown-button {
  gap: 0;
  padding: 0 9px;
}
.rt-sra-cs-form {
  display: flex;
  width: 100%;
  margin: 0;
}
.rt-sra-cs-field {
  flex-grow: 1;
  margin: 0;
}
.rt-sra-cs-back {
  margin: 8px;
  padding: 0 9px;
}
.rt-sra-cs-hit-body {
  max-height: 260px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rt-sra-cs-fade {
  position: relative;
  height: 21px;
  margin-top: -21px;
  background-image: linear-gradient(to top, var(--color-neutral-background-weak, #f5f5f5), transparent);
  pointer-events: none;
}
.rt-sra-cs-hit:hover .rt-sra-cs-fade {
  background-image: linear-gradient(to top, var(--color-neutral-background-hover, #ebebeb), transparent);
}
.rt-sra-cs-hit-head > a,
.rt-sra-cs-hit-head > span:first-child {
  position: relative;
  z-index: 1;
}
.rt-sra-cs-avatar img {
  width: 24px;
  height: 24px;
}
.rt-sra-cs-empty-img {
  width: 68px;
  height: 48px;
  flex: none;
}
.rt-sra-cs-adjust {
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  color: inherit;
  text-decoration: underline;
  cursor: pointer;
}
.rt-sra-cs-note {
  margin: 4px 8px 8px;
  font-size: 12px;
  line-height: 16px;
  color: var(--color-neutral-content-weak, #576f76);
}
`;
})();
