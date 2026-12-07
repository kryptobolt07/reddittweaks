/* Lazy-adopted styles for Content Muting (adopted via RTCore.adoptStyles when active). */
(() => {
  'use strict';
  globalThis.RTContentMuteStyles = `
/* Local Keyword & Content Muting styles (Desktop + Phone Web).
   Aligned with Reddit Tweaks' native design system (post-discovery.css: .rt-filter-summary,
   .rt-raffle-dialog, .rt-redact-control, .rt-redact-popover, .rt-fsheet). */

[data-rt-muted="true"] {
  display: none !important;
}

article[data-rt-muted="true"] + hr,
[data-testid="search-sdui-post"][data-rt-muted="true"] + hr {
  display: none !important;
}

/* Peek mode: temporarily reveal muted posts & comments with clear visual framing */
html[data-rt-mute-peek="true"] [data-rt-muted="true"] {
  display: block !important;
  opacity: 0.72;
  outline: 1.5px dashed var(--color-neutral-border-strong, rgba(128, 128, 128, 0.55));
  outline-offset: -2px;
  border-radius: 12px;
}

html[data-rt-mute-peek="true"] article[data-rt-muted="true"] + hr {
  display: block !important;
}

/* Placeholder mode for muted comments: hide only this comment's own body & actionRow,
   preserving #comment-children when muteCommentReplies === "keep". */
shreddit-comment[data-rt-muted-comment="placeholder"]
  > details
  > .comment-main-grid
  > .col-start-2
  > [slot="comment"],
shreddit-comment[data-rt-muted-comment="placeholder"]
  > details
  > .comment-main-grid
  > .col-start-2
  > [slot="actionRow"],
shreddit-comment[data-rt-muted-comment="placeholder"] > [slot="comment"],
shreddit-comment[data-rt-muted-comment="placeholder"] > [slot="actionRow"] {
  display: none !important;
}

.rt-mute-comment-placeholder {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin: 4px 0 6px;
  padding: 6px 12px;
  border-radius: 10px;
  border: 1px solid var(--color-neutral-border-weak, #e5ebee);
  background: var(--color-neutral-background-weak, color-mix(in srgb, currentColor 6%, transparent));
  color: var(--color-neutral-content-weak, #576f76);
  font: 500 12.5px / 1.35 var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
}

.rt-mute-comment-placeholder svg {
  flex: none;
  width: 15px;
  height: 15px;
  opacity: 0.8;
}

.rt-mute-inline-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 26px;
  padding: 0 10px;
  border-radius: 999px;
  border: 0;
  background: var(--color-secondary-background, #e5ebee);
  color: var(--color-neutral-content-strong, #181c1f);
  font: 600 12px / 1 var(--font-sans, inherit);
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms ease;
}

.rt-mute-inline-btn:hover {
  background: var(--color-secondary-background-hover, #d9e1e5);
}

.rt-mute-inline-btn:focus-visible {
  outline: 2px solid var(--color-global-focus, #0079d3);
  outline-offset: 1px;
}

.rt-mute-meta-chip {
  display: inline-flex;
  align-items: center;
  margin-inline-start: 6px;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.4;
  background: var(--color-secondary-background, #e5ebee);
  color: var(--color-neutral-content-weak, #576f76);
  white-space: nowrap;
}

/* Native-styled "N muted · Show · Manage" pill (matches .rt-filter-summary in post-discovery.css) */
.rt-mute-peek-bar {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  margin: 6px 0 8px;
  padding: 0 4px 0 12px;
  border-radius: 999px;
  border: 1px solid var(--color-neutral-border-weak, transparent);
  background: var(--color-secondary-background, #e5ebee);
  color: var(--color-neutral-content-strong, #181c1f);
  font: 600 12px / 16px var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
  max-width: 100%;
  box-sizing: border-box;
}

.rt-community-controls > .rt-mute-peek-bar {
  margin: 0;
}

.rt-mute-peek-bar > svg {
  flex: none;
  width: 15px;
  height: 15px;
  color: var(--color-neutral-content-weak, #576f76);
}

.rt-mute-peek-bar[data-active="true"] {
  border-color: var(--color-brand-background, #d93900);
  background: color-mix(
    in srgb,
    var(--color-brand-background, #d93900) 12%,
    var(--color-neutral-background, #fff)
  );
}

.rt-mute-peek-action {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 24px;
  padding: 0 10px;
  border: 0;
  border-radius: 999px;
  background: var(--color-neutral-background, #fff);
  color: var(--color-neutral-content-strong, #181c1f);
  font: 600 12px / 1 var(--font-sans, inherit);
  cursor: pointer;
  white-space: nowrap;
}

.rt-mute-peek-action:hover {
  background: var(--color-neutral-background-hover, #e8edef);
}

.rt-mute-peek-action-subtle {
  background: transparent;
  color: var(--color-neutral-content-weak, #576f76);
}

.rt-mute-peek-action-subtle:hover {
  background: var(--color-secondary-background-hover, #d9e1e5);
  color: var(--color-neutral-content-strong, #181c1f);
}

.rt-mute-peek-action:focus-visible {
  outline: 2px solid var(--color-global-focus, #0079d3);
  outline-offset: 1px;
}

/* Non-destructive banner when opening a direct link to a post matching a mute rule */
.rt-mute-open-post-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  margin: 8px 0;
  padding: 8px 12px;
  border-radius: 12px;
  border: 1px solid var(--color-neutral-border-weak, #e5ebee);
  background: var(--color-neutral-background-weak, color-mix(in srgb, currentColor 6%, transparent));
  color: var(--color-neutral-content-strong, #181c1f);
  font: 500 13px / 1.35 var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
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

.rt-mute-toast-edit {
  appearance: none;
  border: 0;
  border-radius: 999px;
  padding: 4px 8px;
  background: transparent;
  color: inherit;
  font-family: inherit;
  font-size: 12px;
  line-height: 1.2;
  font-weight: 600;
  opacity: 0.85;
  cursor: pointer;
}

.rt-mute-toast > span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rt-mute-toast-undo {
  appearance: none;
  border: 0;
  border-radius: 999px;
  padding: 4px 12px;
  background: var(--color-brand-background, #d93900);
  color: #fff;
  font-family: inherit;
  font-size: 12px;
  line-height: 1.2;
  font-weight: 700;
  cursor: pointer;
}

/* Mute manager: what to mute, your rules, and where nothing is muted. Reuses the redaction dialog's card, fields, menus
   and community picker. */
.rt-mute-dialog .rt-raffle-form {
  gap: 20px;
  padding-top: 8px;
}

.rt-mute-dialog [hidden] {
  display: none !important;
}

.rt-mute-compose {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px;
  border: 1px solid var(--color-neutral-border-weak, #e5ebee);
  border-radius: 16px;
  background: var(--color-neutral-background-weak, color-mix(in srgb, currentColor 4%, transparent));
  scroll-margin-top: 16px;
}

.rt-mute-compose[data-editing="true"] {
  border-color: var(--color-brand-background, #d93900);
}

.rt-mute-editing {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  margin: -14px -14px 0;
  padding: 8px 14px;
  border-radius: 15px 15px 0 0;
  background: color-mix(in srgb, var(--color-brand-background, #d93900) 12%, transparent);
  color: var(--color-neutral-content-strong, #181c1f);
  font-size: 13px;
  line-height: 18px;
}

.rt-mute-editing > svg {
  flex: none;
  color: var(--color-brand-background, #d93900);
}

.rt-mute-editing-label {
  flex: none;
  font-weight: 700;
}

.rt-mute-editing-lead {
  display: inline-flex;
  flex: none;
}

.rt-mute-editing-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}

.rt-mute-editing .rt-mute-link {
  flex: none;
}

.rt-mute-tag-editing {
  background: color-mix(in srgb, var(--color-brand-background, #d93900) 16%, transparent);
  color: color-mix(
    in srgb,
    var(--color-brand-background, #d93900) 75%,
    var(--color-neutral-content-strong, #181c1f)
  );
  font-weight: 700;
}

.rt-mute-kinds {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 2px;
  margin-inline: -6px;
}

.rt-mute-kind {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 32px;
  padding: 0 6px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--color-neutral-content-weak, #576f76);
  font-family: inherit;
  font-size: 12.5px;
  line-height: 16px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}

.rt-mute-kind:hover {
  background: var(--color-neutral-background-hover, #e8edef);
  color: var(--color-neutral-content-strong, #181c1f);
}

.rt-mute-kind[aria-checked="true"] {
  background: var(--color-secondary-background-selected, var(--color-secondary-background, #cbd8de));
  color: var(--color-neutral-content-strong, #181c1f);
}

.rt-mute-kind svg {
  flex: none;
}

.rt-mute-entry {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}

.rt-mute-entry-slot {
  flex: 1;
  min-width: 0;
}

.rt-mute-entry-field {
  display: flex;
  align-items: center;
  gap: 8px;
  box-sizing: border-box;
  height: 40px;
  padding: 0 12px;
  border: 1px solid var(--color-neutral-border, #d4dadc);
  border-radius: 20px;
  background: var(--color-neutral-background, #fff);
  color: var(--color-neutral-content-weak, #576f76);
  cursor: text;
}

.rt-mute-entry-field:focus-within {
  border-color: var(--color-neutral-border-strong, #5c6c74);
  outline: 2px solid var(--color-a-default, #216ba5);
  outline-offset: 1px;
}

.rt-mute-entry-icon {
  display: inline-flex;
  flex: none;
}

dialog.rt-mute-dialog .rt-mute-entry-field > input.rt-mute-entry-input {
  flex: 1;
  min-width: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  outline: 0;
  background: transparent;
  color: var(--color-neutral-content-strong, #181c1f);
  font: inherit;
  font-size: 14px;
}

.rt-mute-entry > button {
  flex: none;
  height: 40px;
  padding: 0 18px;
}

.rt-mute-options-toggle {
  appearance: none;
  display: flex;
  align-items: center;
  align-self: stretch;
  gap: 8px;
  min-height: 28px;
  padding: 0 4px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--color-neutral-content-weak, #576f76);
  font-family: inherit;
  font-size: 12px;
  line-height: 16px;
  font-weight: 500;
  text-align: start;
  cursor: pointer;
}

.rt-mute-options-toggle:hover {
  color: var(--color-neutral-content-strong, #181c1f);
}

.rt-mute-options-toggle svg {
  flex: none;
}

.rt-mute-options-toggle > svg:last-child {
  margin-inline-start: auto;
  transition: transform 0.15s ease;
}

.rt-mute-options-toggle[aria-expanded="true"] > svg:last-child {
  transform: rotate(180deg);
}

.rt-mute-options-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rt-mute-dialog .rt-mute-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 12px;
}

.rt-mute-dialog .rt-mute-full {
  grid-column: 1 / -1;
}

.rt-mute-dialog .rt-mute-targets-row,
.rt-mute-dialog .rt-mute-chip-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.rt-mute-dialog .rt-mute-chip-row:empty {
  display: none;
}

.rt-mute-dialog .rt-mute-sub-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  max-width: 100%;
  box-sizing: border-box;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--color-secondary-background, #e5ebee);
  color: var(--color-neutral-content-strong, #181c1f);
  font-size: 13px;
  font-weight: 600;
}

.rt-mute-sub-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rt-mute-dialog .rt-mute-sub-chip button {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--color-neutral-content-weak, #576f76);
  cursor: pointer;
}

.rt-mute-dialog .rt-mute-sub-chip button:hover {
  background: var(--color-secondary-background-hover, #d9e1e5);
  color: var(--color-neutral-content-strong, #181c1f);
}

.rt-mute-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.rt-mute-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 24px;
}

.rt-mute-dialog .rt-mute-section-title {
  margin: 0;
  color: var(--color-neutral-content-strong, #181c1f);
  font-family: inherit;
  font-size: 14px;
  line-height: 20px;
  font-weight: 700;
}

.rt-mute-count {
  margin-inline-start: 8px;
  color: var(--color-neutral-content-weak, #576f76);
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.rt-mute-link {
  appearance: none;
  padding: 4px 0;
  border: 0;
  background: transparent;
  color: var(--color-a-default, #216ba5);
  font-family: inherit;
  font-size: 12px;
  line-height: 16px;
  font-weight: 600;
  cursor: pointer;
}

.rt-mute-link:hover {
  text-decoration: underline;
}

.rt-mute-tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
}

.rt-mute-filters {
  display: flex;
  flex-wrap: wrap;
  flex: 1 1 100%;
  gap: 4px;
}

.rt-mute-filter {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--color-neutral-border-weak, #e5ebee);
  border-radius: 999px;
  background: transparent;
  color: var(--color-neutral-content-weak, #576f76);
  font-family: inherit;
  font-size: 12px;
  line-height: 16px;
  font-weight: 600;
  cursor: pointer;
}

.rt-mute-filter:hover {
  background: var(--color-neutral-background-hover, #e8edef);
}

.rt-mute-filter[aria-pressed="true"] {
  border-color: var(--color-neutral-border-strong, #5c6c74);
  color: var(--color-neutral-content-strong, #181c1f);
}

.rt-mute-filter-count {
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  opacity: 0.75;
}

.rt-mute-find {
  display: inline-flex;
  align-items: center;
  flex: 1 1 100%;
  gap: 6px;
  box-sizing: border-box;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--color-neutral-border-weak, #e5ebee);
  border-radius: 999px;
  color: var(--color-neutral-content-weak, #576f76);
}

dialog.rt-mute-dialog .rt-mute-find > input {
  flex: 1;
  min-width: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  padding: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--color-neutral-content-strong, #181c1f);
  font: inherit;
  font-size: 13px;
}

.rt-mute-find:focus-within {
  outline: 2px solid var(--color-a-default, #216ba5);
  outline-offset: 1px;
}

.rt-mute-dialog .rt-mute-list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--color-neutral-border-weak, #e5ebee);
  border-radius: 16px;
  max-height: min(42vh, 360px);
  overflow-y: auto;
  overscroll-behavior: contain;
}

.rt-mute-dialog .rt-mute-list-item {
  display: flex;
  align-items: center;
  flex: none;
  gap: 12px;
  margin: 0;
  padding: 10px 12px;
}

.rt-mute-dialog .rt-mute-list-item + .rt-mute-list-item {
  border-top: 1px solid var(--color-neutral-border-weak, #e5ebee);
}

.rt-mute-dialog .rt-mute-list-item[data-editing="true"] {
  background: var(--color-neutral-background-hover, #e8edef);
}

.rt-mute-dialog .rt-mute-list-item[data-enabled="false"] > :is(.rt-mute-list-lead, .rt-mute-list-copy) {
  opacity: 0.5;
}

/* Words, domains and flairs wear a tinted tile; users and communities their own picture. */
.rt-mute-list-lead {
  --rt-mute-tint: #0079d3;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--rt-mute-tint) 16%, transparent);
  color: color-mix(in srgb, var(--rt-mute-tint) 78%, var(--color-neutral-content-strong, #181c1f));
}

[data-kind="keyword"] > .rt-mute-list-lead {
  --rt-mute-tint: #ff4500;
}

[data-kind="flair"] > .rt-mute-list-lead {
  --rt-mute-tint: #8250df;
}

:is([data-kind="subreddit"], [data-kind="user"]) > .rt-mute-list-lead {
  background: transparent;
}

.rt-mute-dialog .rt-mute-list-copy {
  display: flex;
  flex-direction: column;
  flex: 1;
  gap: 4px;
  min-width: 0;
}

.rt-mute-dialog .rt-mute-list-title {
  font-size: 14px;
  line-height: 18px;
  font-weight: 600;
  color: var(--color-neutral-content-strong, #181c1f);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rt-mute-dialog .rt-mute-list-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.rt-mute-dialog .rt-mute-list-meta:empty {
  display: none;
}

.rt-mute-tag {
  max-width: 100%;
  box-sizing: border-box;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--color-neutral-background-weak, color-mix(in srgb, currentColor 8%, transparent));
  color: var(--color-neutral-content-weak, #576f76);
  font-size: 11px;
  line-height: 16px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rt-mute-tag-time {
  background: color-mix(in srgb, var(--color-brand-background, #d93900) 14%, transparent);
  color: color-mix(
    in srgb,
    var(--color-brand-background, #d93900) 70%,
    var(--color-neutral-content-strong, #181c1f)
  );
}

.rt-mute-where {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  color: var(--color-neutral-content-weak, #576f76);
  font-size: 12px;
  line-height: 18px;
}

.rt-mute-stack {
  display: inline-flex;
  flex: none;
}

.rt-mute-stack > * + * {
  margin-inline-start: -6px;
}

.rt-mute-stack > .rt-community-icon {
  box-shadow: 0 0 0 2px var(--color-neutral-background, #fff);
}

.rt-mute-where-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rt-mute-dialog .rt-mute-list-actions {
  display: inline-flex;
  align-items: center;
  flex: none;
  gap: 2px;
}

.rt-mute-icon-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--color-neutral-content-weak, #576f76);
  cursor: pointer;
}

.rt-mute-icon-btn:hover {
  background: var(--color-neutral-background-hover, #e8edef);
  color: var(--color-neutral-content-strong, #181c1f);
}

.rt-mute-icon-danger:hover {
  color: var(--color-danger-content, #b42318);
}

dialog.rt-mute-dialog input.rt-mute-switch {
  appearance: none;
  position: relative;
  flex: none;
  width: 36px;
  height: 20px;
  margin: 0 0 0 6px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  opacity: 1;
  background: var(--color-neutral-border-strong, #7c8a91);
  cursor: pointer;
  transition: background-color 0.15s ease;
}

dialog.rt-mute-dialog input.rt-mute-switch::before {
  content: none;
}

dialog.rt-mute-dialog input.rt-mute-switch::after {
  content: "";
  position: absolute;
  inset: 2px auto auto 2px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #fff;
  transition: transform 0.15s ease;
}

dialog.rt-mute-dialog input.rt-mute-switch:checked {
  background: var(--color-brand-background, #d93900);
}

dialog.rt-mute-dialog input.rt-mute-switch:checked::after {
  transform: translateX(16px);
}

.rt-mute-dialog
  :is(
    .rt-mute-kind,
    .rt-mute-filter,
    .rt-mute-icon-btn,
    .rt-mute-options-toggle,
    .rt-mute-link,
    .rt-mute-switch,
    .rt-mute-sub-chip button
  ):focus-visible {
  outline: 2px solid var(--color-a-default, #216ba5);
  outline-offset: 2px;
}

.rt-mute-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  margin: 0;
  padding: 24px 16px;
  text-align: center;
  color: var(--color-neutral-content-weak, #576f76);
  font-size: 13px;
  line-height: 18px;
}

.rt-mute-empty-icon {
  display: inline-flex;
  margin-bottom: 4px;
}

.rt-mute-empty-title {
  color: var(--color-neutral-content-strong, #181c1f);
  font-size: 14px;
  font-weight: 700;
}

.rt-mute-empty-text {
  max-width: 360px;
}

.rt-mute-none {
  margin: 0;
  padding: 16px;
  text-align: center;
  color: var(--color-neutral-content-weak, #576f76);
  font-size: 13px;
}

.rt-mute-allow .rt-mute-chip-row:not(:empty) {
  margin-bottom: 6px;
}

.rt-mute-allow .rt-redact-control {
  width: auto;
  align-self: flex-start;
}

.rt-mute-allow .rt-redact-control > svg:last-child {
  margin-inline-start: 4px;
}

.rt-mute-dialog .rt-raffle-status:empty {
  display: none;
}

.rt-mute-dialog .rt-raffle-status[data-error="true"] {
  color: var(--color-danger-content, #b42318);
}

/* Chosen reads as chosen: filled and ticked, in both themes. */
.rt-mute-dialog .rt-mute-targets-row .rt-fsheet-chip[aria-pressed="true"] {
  background: var(--color-neutral-content-strong, #181c1f);
  border-color: var(--color-neutral-content-strong, #181c1f);
  color: var(--color-neutral-background, #fff);
}

.rt-mute-dialog .rt-mute-targets-row .rt-fsheet-chip[aria-pressed="true"]::before {
  content: "";
  flex: none;
  width: 5px;
  height: 9px;
  margin: -3px 4px 0 0;
  border: solid currentColor;
  border-width: 0 2px 2px 0;
  transform: rotate(45deg);
}

@media (prefers-reduced-motion: reduce) {
  .rt-mute-options-toggle > svg:last-child,
  dialog.rt-mute-dialog input.rt-mute-switch,
  dialog.rt-mute-dialog input.rt-mute-switch::after {
    transition: none;
  }
}

/* Beside a touch selection, above the browser's own bar. */
.rt-mute-selection {
  position: fixed;
  left: 50%;
  bottom: max(20px, env(safe-area-inset-bottom, 0px) + 14px);
  transform: translateX(-50%);
  z-index: 2147483000;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: calc(100vw - 24px);
  height: 44px;
  padding: 0 18px;
  border: 0;
  border-radius: 999px;
  background: var(--color-neutral-content-strong, #181c1f);
  color: var(--color-neutral-background, #fff);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.28);
  font: 600 14px / 20px var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
  user-select: none;
  cursor: pointer;
}

.rt-mute-selection > svg {
  flex: none;
}

.rt-mute-selection > span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rt-mute-dialog h2:focus {
  outline: none;
}

.rt-mute-peek-chip {
  display: none;
}

/* Phones: a count in a row that is already there, and one thin line for anything else. Drawn small, pressed large. */
@media (max-width: 767.98px) {
  .rt-mute-peek-bar[data-phone="true"],
  .rt-community-controls > .rt-mute-peek-bar[data-phone="true"] {
    display: flex;
    justify-content: flex-end;
    min-height: 0;
    margin: 2px 12px;
    padding: 0;
    border: 0;
    background: transparent;
  }
  .rt-community-controls > .rt-mute-peek-bar[data-phone="true"],
  .rt-unread-bar > .rt-mute-peek-bar[data-phone="true"] {
    margin: 0;
  }
  .rt-community-controls > .rt-mute-peek-bar[data-phone="true"] {
    margin-inline-start: auto;
  }
  .rt-mute-peek-bar[data-phone="true"] > :not(.rt-mute-peek-chip) {
    display: none;
  }
  .rt-mute-peek-bar[data-phone="true"] > .rt-mute-peek-chip {
    appearance: none;
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 28px;
    padding: 0 8px;
    border: 0;
    border-radius: 999px;
    background: transparent;
    color: var(--color-neutral-content-weak, #576f76);
    font: 600 12px / 16px var(--font-sans, inherit);
    font-variant-numeric: tabular-nums;
  }
  .rt-mute-peek-bar[data-phone="true"][data-active="true"] > .rt-mute-peek-chip {
    color: var(--color-brand-background, #d93900);
  }
  .rt-mute-peek-chip > .rt-mute-peek-word {
    white-space: pre;
    margin-inline-start: -4px;
  }
  .rt-unread-bar[data-fit="2"] .rt-mute-peek-word,
  .rt-unread-bar[data-fit="3"] .rt-mute-peek-word {
    display: none;
  }
  .rt-unread-bar > .rt-mute-peek-bar[data-phone="true"] {
    flex: none;
  }
  .rt-mute-peek-chip::after,
  .rt-mute-comment-placeholder .rt-mute-inline-btn::after,
  .rt-mute-open-post-banner .rt-mute-inline-btn::after {
    content: "";
    position: absolute;
    inset: -8px 0;
  }
  .rt-mute-comment-placeholder,
  .rt-mute-open-post-banner {
    flex-wrap: nowrap;
    gap: 6px;
    min-height: 28px;
    margin: 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--color-neutral-content-weak, #576f76);
    font-size: 12px;
    line-height: 16px;
  }
  .rt-mute-open-post-banner {
    margin: 2px 16px;
    justify-content: flex-start;
  }
  .rt-mute-placeholder-text,
  .rt-mute-open-post-banner > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .rt-mute-comment-placeholder .rt-mute-inline-btn,
  .rt-mute-open-post-banner .rt-mute-inline-btn {
    position: relative;
    height: 28px;
    padding: 0 8px;
    background: transparent;
    color: var(--color-neutral-content-strong, inherit);
    font-size: 12px;
  }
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
  .rt-mute-toast-edit {
    flex: none;
    min-height: 40px;
    padding: 0 10px;
    margin-inline-start: auto;
    font-size: 13px;
  }
  .rt-mute-toast-undo {
    flex: none;
    min-height: 40px;
    padding: 0 14px;
    background: transparent;
    color: var(--color-brand-background, #ff5c26);
    font-size: 13px;
  }
  .rt-mute-dialog .rt-mute-inline-btn {
    height: 40px;
    min-width: 44px;
    padding: 0 14px;
    font-size: 13px;
  }
}

@media (max-width: 639px) {
  .rt-mute-compose {
    padding: 12px;
  }
  .rt-mute-editing {
    margin: -12px -12px 0;
    padding: 8px 12px;
  }
  .rt-mute-kinds {
    flex-wrap: nowrap;
    margin-inline: -12px;
    padding-inline: 12px;
    overflow-x: auto;
    scrollbar-width: none;
    overscroll-behavior-x: contain;
  }
  .rt-mute-kind {
    flex: none;
    height: 40px;
    padding: 0 12px;
    font-size: 14px;
  }
  .rt-mute-compose[data-editing="true"] .rt-mute-entry {
    flex-wrap: wrap;
  }
  .rt-mute-compose[data-editing="true"] .rt-mute-entry-slot {
    flex: 1 1 100%;
  }
  .rt-mute-compose[data-editing="true"] .rt-mute-entry > button {
    flex: 1;
  }
  .rt-mute-entry-field,
  .rt-mute-entry > button {
    height: 44px;
  }
  dialog.rt-mute-dialog .rt-mute-entry-field > input.rt-mute-entry-input,
  dialog.rt-mute-dialog .rt-mute-find > input {
    font-size: 16px;
  }
  .rt-mute-options-toggle {
    min-height: 40px;
    font-size: 13px;
  }
  .rt-mute-dialog .rt-mute-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .rt-mute-dialog .rt-mute-list {
    max-height: none;
    overflow: visible;
  }
  .rt-mute-dialog .rt-mute-targets-row .rt-fsheet-chip {
    min-height: 40px;
  }
  .rt-mute-filters {
    flex: 1 1 100%;
    flex-wrap: nowrap;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .rt-mute-filter {
    flex: none;
    height: 36px;
    padding: 0 14px;
    font-size: 13px;
  }
  .rt-mute-find {
    flex: 1 1 100%;
    height: 44px;
  }
  .rt-mute-link {
    min-height: 40px;
    font-size: 13px;
  }
  .rt-mute-dialog .rt-mute-list-item {
    padding: 10px 8px 10px 12px;
  }
  .rt-mute-dialog .rt-mute-list-title {
    font-size: 15px;
    line-height: 20px;
  }
  .rt-mute-tag,
  .rt-mute-where {
    font-size: 12px;
  }
  .rt-mute-icon-btn {
    width: 40px;
    height: 40px;
  }
  dialog.rt-mute-dialog input.rt-mute-switch::before {
    content: "";
    position: absolute;
    inset: -10px -4px;
  }
  .rt-mute-dialog .rt-mute-sub-chip {
    height: 40px;
    padding: 0 2px 0 10px;
    font-size: 14px;
  }
  .rt-mute-dialog .rt-mute-sub-chip button {
    width: 36px;
    height: 36px;
  }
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
`;
})();
