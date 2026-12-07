export const icons: Record<string, string> = {
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  refresh: '<path d="M20 8a8.9443 8.9443 0 1 0 0 8M20 3v5h-5"/>',
  back: '<path d="m14 5-7 7 7 7"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  up: '<path d="m6 14 6-6 6 6"/>',
  down: '<path d="m6 10 6 6 6-6"/>',
  calendar:
    '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4M17 3v4M3 11h18M8 15h2M14 15h2"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>'
};

export const css = `
    :host { display:block; position:relative; z-index:1; isolation:isolate; flex-shrink:0; min-width:0;
      color:var(--color-neutral-content-strong,#0f1a1c); font:14px/1.4 var(--font-sans, -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif);
      --rcs-bg:var(--color-neutral-background,#fff); --rcs-soft:var(--color-neutral-background-weak,#f2f4f5);
      --rcs-text:var(--color-neutral-content-strong,#0f1a1c); --rcs-muted:var(--color-neutral-content-weak,#576f76);
      --rcs-line:var(--color-neutral-border-weak,#e5e8eb); --rcs-hover:var(--color-neutral-background-hover,#e8edef);
      --rcs-accent:#ff4500; }
    :host([hidden]) { display:none!important; } * { box-sizing:border-box; } [hidden] { display:none!important; }
    button,input { font:inherit; } button { cursor:pointer; } svg { width:18px; height:18px; fill:none; stroke:currentColor; stroke-width:1.8; flex:none; }
    .bar { display:flex; gap:6px; align-items:center; padding:8px 12px; background:var(--rcs-bg); }
    .field { display:flex; flex:1; min-width:0; gap:8px; align-items:center; background:var(--rcs-soft); border-radius:20px; padding:0 10px; height:40px; color:var(--rcs-muted); border:1px solid transparent; }
    .field:focus-within { border-color:var(--rcs-muted); } input { width:100%; min-width:0; border:0; outline:0; background:transparent; color:var(--rcs-text); font-size:12px; height:36px; }
    input::placeholder { color:var(--rcs-muted); opacity:1; } input::-webkit-search-cancel-button { display:none; }
    .icon { display:grid; place-items:center; padding:0; width:28px; height:28px; border:0; border-radius:50%; background:transparent; color:var(--rcs-muted); flex:none; }
    .icon:hover,.toggle:hover,.load:hover { background:var(--rcs-hover); } button:focus-visible,a:focus-visible { outline:2px solid var(--rcs-accent); outline-offset:2px; } .icon:focus-visible { outline:0; background:var(--rcs-hover); box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--rcs-text) 24%,transparent); }
    .icon:disabled { opacity:.35; cursor:default; } .toggle { display:flex; align-items:center; gap:7px; margin:5px 12px; padding:6px 10px; border:0; border-radius:20px; background:transparent; color:var(--rcs-muted); font-size:12px; }
    .panel { position:absolute; top:100%; left:0; right:0; background:var(--rcs-bg); border-bottom:1px solid var(--rcs-line); box-shadow:0 8px 16px #00000010; }
    .scope { display:flex;gap:3px;padding:0 12px 6px;background:var(--rcs-bg); }
    .scope button { border:0;border-radius:999px;padding:3px 10px;font-size:11px;color:var(--rcs-muted);background:transparent; }
    .scope button[aria-pressed=true] { color:var(--rcs-text);background:var(--rcs-soft);font-weight:600; }
    :host([data-rcs-compact]) .scope { padding:0 6px 4px; }
    .conversation-panel .message-heading { display:block; }
    .conversation-panel .message-heading .time { overflow:hidden;text-overflow:ellipsis;white-space:nowrap; }
    .conversation-panel .preview { font-size:12px;-webkit-line-clamp:2; }
    .conversation-panel { height:var(--rcs-list-height,320px); display:flex; flex-direction:column; }
    .conversation-panel .results { max-height:none; flex:1; min-height:0; }
    .meta { padding:3px 9px; display:flex; align-items:center; justify-content:space-between; gap:6px; color:var(--rcs-muted); font-size:10px; border-bottom:1px solid var(--rcs-line); }
    .meta [role=status] { flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap; }
    .load:not(.rcs-refresh),.date-chip { display:inline-flex;align-items:center;justify-content:center;gap:5px;min-height:26px;font-size:11px;font-weight:600;color:var(--rcs-text);border:1px solid var(--rcs-line);border-radius:999px;padding:4px 10px;background:var(--rcs-soft);white-space:nowrap;flex-shrink:0; }
    .results { max-height:min(360px,50vh); overflow:auto; overscroll-behavior:contain; padding:4px 0; }
    .day-heading { position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:10px;height:28px;margin:0;padding:0 10px;color:var(--rcs-muted);background:var(--rcs-bg);font-size:10px;font-weight:600; }
    .day-heading::before,.day-heading::after { content:'';flex:1;height:1px;background:var(--rcs-line); }
    .result { display:flex; align-items:center; gap:10px; width:100%; text-align:left; padding:11px 14px; color:var(--rcs-text); background:transparent; border:0; border-left:0; text-decoration:none; }
    .result:hover,.result.active { background:var(--rcs-soft); }
    .result:focus-visible { outline:0;box-shadow:none; }
    .result.active { position:relative; }
    .result.active::before { content:'';position:absolute;inset-block:8px;left:0;width:3px;border-radius:0 3px 3px 0;background:color-mix(in srgb,var(--rcs-accent) 35%,transparent); }
    .avatar { position:relative;display:grid; place-items:center; width:32px; height:32px; border-radius:50%; color:var(--rcs-muted); background:var(--rcs-soft); font-weight:600; flex:none; overflow:hidden; }
    .avatar img { position:absolute;inset:0;width:100%; height:100%; object-fit:cover; object-position:center; }
    .avatar img.avatar-snoovatar { object-fit:contain; object-position:center bottom; }
    .copy { min-width:0; flex:1; } .name { display:block; font-size:13px; font-weight:600; } .preview { display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; margin-top:4px; font-size:13px; overflow-wrap:anywhere; }
    .time { display:block; color:var(--rcs-muted); font-size:11px; font-weight:400; margin-top:2px; } .hint,.empty { color:var(--rcs-muted); padding:20px 16px; font-size:12px; text-align:center; }
    mark { background:#ffcc804d; color:inherit; border-radius:2px; } .count { font-size:11px; color:var(--rcs-muted); white-space:nowrap; }
    :host([data-rcs-ui=messages]) .bar { width:100%;padding:6px 8px 2px;gap:4px; }
    :host([data-rcs-ui=messages]) .field { height:40px; }
    :host([data-rcs-ui=messages]) input { height:36px;font-size:12px; }
    .date-chip { max-width:52%;color:var(--rcs-accent);background:color-mix(in srgb,var(--rcs-accent) 8%,var(--rcs-bg));border-color:color-mix(in srgb,var(--rcs-accent) 20%,var(--rcs-line)); }
    .date-chip { padding:0 3px 0 8px;gap:2px; }
    .date-chip-edit { border:0;padding:4px 0;min-width:0;background:transparent;color:inherit;font:inherit;overflow:hidden;text-overflow:ellipsis; }
    .date-chip .date-remove { width:20px;height:20px;color:inherit; }
    .date-chip .date-remove svg { width:12px;height:12px; }
    .date-chip:hover { background:color-mix(in srgb,var(--rcs-accent) 14%,var(--rcs-bg)); }
    .icon.filtered { background:var(--rcs-hover);color:var(--rcs-accent); }
    .message-panel { width:min(480px,calc(100% - 16px));left:50%;right:auto;transform:translateX(-50%);margin-top:0;border:1px solid var(--rcs-line);border-radius:12px;overflow:hidden; }
    .message-panel .result { gap:7px;padding:7px 9px;align-items:start; }
    .message-panel .results { overflow-anchor:none;max-height:min(320px,var(--rcs-message-height,42vh)); }
    .message-panel .avatar { width:24px;height:24px;margin-top:1px;font-size:11px; }
    .message-panel .avatar svg { width:15px;height:15px; }
    .message-heading { display:flex;flex-wrap:wrap;align-items:baseline;column-gap:8px;row-gap:0;min-width:0; }
    .message-heading .name { flex:1 0 auto;min-width:0;max-width:100%;white-space:normal;overflow-wrap:anywhere;font-size:12px; }
    .message-heading .time { margin:0 0 0 auto;white-space:nowrap;font-size:10px; }
    .you-prefix { color:var(--rcs-muted);font-weight:400; }
    .message-panel .preview.has-image { display:block;max-height:none;-webkit-line-clamp:unset; }
    .message-panel .preview { -webkit-line-clamp:2;font-size:12px;line-height:1.45;margin-top:2px; }
    :host([data-rcs-compact]) .bar { padding:4px 6px;gap:2px; }
    :host([data-rcs-ui=messages][data-rcs-compact]) .bar { padding-bottom:2px; }
    :host([data-rcs-compact]) .field { height:40px;gap:4px;padding:0 7px; }
    :host([data-rcs-compact]) input { height:36px;font-size:12px; }
    :host([data-rcs-compact]) .icon { width:24px;height:24px; }
    :host([data-rcs-compact]) svg { width:16px;height:16px; }
    :host([data-rcs-compact]) .toggle { margin:3px 6px;padding:4px 7px; }
    :host([data-rcs-compact]) .count { font-size:10px; }
    :host([data-rcs-compact]) .meta { padding:5px 8px;font-size:10px;gap:4px; }
    :host([data-rcs-compact]) .result { padding:7px 8px;gap:7px; }
    :host([data-rcs-compact]) .avatar { width:26px;height:26px; }
    :host([data-rcs-compact]) .name { font-size:12px; }
    :host([data-rcs-compact]) .message-panel { width:min(320px,calc(100% - 12px));margin-top:0;border-radius:9px; }
    :host([data-rcs-compact]) .message-panel .results { max-height:min(210px,var(--rcs-message-height,42vh)); }
    :host([data-rcs-compact]) .message-panel .avatar { width:22px;height:22px; }
    :host([data-rcs-compact]) .date-chip,:host([data-rcs-compact]) .load:not(.rcs-refresh) { min-height:24px;font-size:10px; }
    :host([data-rcs-compact]) .load:not(.rcs-refresh) { padding:3px 7px; }
    :host([data-rcs-compact]) .date-chip { padding:0 2px 0 7px; }
    :host([data-rcs-compact]) .date-chip .date-remove { width:20px;height:20px; }
    :host([data-rcs-ui=minimized-search]) .icon { width:24px;height:24px; }
    :host([data-rcs-ui=minimized-search]) svg { width:16px;height:16px; }
    :host([data-rcs-ui=messages]) .bar { padding:6px 8px 3px; }
    :host([data-rcs-ui=messages]) .room-applied-filters { display:flex;flex-wrap:nowrap;align-items:center;gap:6px;height:32px;min-width:0;max-width:100%;padding:2px 8px 5px;overflow:hidden; }
    .room-applied-filters .sender-chip,.room-applied-filters .room-type-chip { flex:0 0 auto;max-width:min(260px,75vw);min-height:25px;font-size:10px;padding:2px 4px 2px 8px; }
    .room-applied-filters .room-add-sender { display:grid;place-items:center;flex:0 0 24px;width:24px;height:24px;padding:0;border:1px solid var(--rcs-line);border-radius:50%;color:var(--rcs-muted);background:var(--rcs-bg); }
    .room-add-sender svg { width:13px;height:13px; }
    :host([data-rcs-ui=messages]) .message-panel { left:0;right:0;top:100%;transform:none;width:100%;height:var(--rcs-room-results-height,320px);margin:0;border:0;border-radius:0;box-shadow:none;display:flex;flex-direction:column; }
    :host([data-rcs-ui=messages]) .message-panel .results { flex:1;min-height:0;max-height:none;padding:0;overflow-anchor:none;scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--rcs-muted) 28%,transparent) transparent; }
    .room-spacer { flex:none;pointer-events:none;overflow-anchor:none; }
    :host([data-rcs-ui=messages]) .message-panel .results::-webkit-scrollbar { width:5px; }
    :host([data-rcs-ui=messages]) .message-panel .results::-webkit-scrollbar-thumb { border-radius:4px;background:color-mix(in srgb,var(--rcs-muted) 28%,transparent); }
    :host([data-rcs-ui=messages]) .message-panel .meta { padding:0 8px;min-height:24px;border:0;font:var(--rcs-row-time-font,var(--font-10,10px/1.5 var(--font-sans,Arial,sans-serif))); }
    :host([data-rcs-ui=messages]) .message-panel .result { padding:var(--rcs-row-padding-block,8px) var(--rcs-row-padding-inline,12px);gap:var(--rcs-row-gap,8px);min-height:var(--rcs-row-min-height,64px); }
    :host([data-rcs-ui=messages]) .message-panel .name { flex:1;min-width:0;color:var(--rcs-row-title-color,var(--rcs-text));font:var(--rcs-row-title-font,var(--font-12,12px/1.5 var(--font-sans,Arial,sans-serif)));font-weight:400;overflow:hidden;text-overflow:ellipsis;white-space:nowrap; }
    :host([data-rcs-ui=messages]) .message-heading { flex-wrap:nowrap; }
    :host([data-rcs-ui=messages]) .message-panel .preview { -webkit-line-clamp:3;color:var(--rcs-row-preview-color,var(--rcs-muted));font:var(--rcs-row-preview-font,var(--font-12,12px/1.5 var(--font-sans,Arial,sans-serif)));margin-top:var(--rcs-row-body-gap,2px); }
    :host([data-rcs-ui=messages]) .message-panel .avatar { width:var(--rcs-row-avatar-size,32px);height:var(--rcs-row-avatar-size,32px);flex:0 0 var(--rcs-row-avatar-size,32px);margin-top:0; }
    :host([data-rcs-ui=messages]) .message-panel .time { color:var(--rcs-row-time-color,var(--rcs-muted));font:var(--rcs-row-time-font,var(--font-10,10px/1.5 var(--font-sans,Arial,sans-serif))); }
    :host([data-rcs-ui=messages]) mark { background:color-mix(in srgb,var(--rcs-accent) 22%,var(--rcs-bg));font-weight:650; }
    :host([data-rcs-ui=messages]) .result.active { background:var(--rcs-soft); }
    :host([data-rcs-ui=messages]) .result.active::before { inset-block:8px;background:color-mix(in srgb,var(--rcs-accent) 35%,transparent); }
    .room-coverage { padding:5px 10px;font-size:10px;color:var(--rcs-muted); }
    :host([data-rcs-ui=messages]) .field > .icon { width:24px;height:24px; }
    :host([data-rcs-ui=messages]) .field > .icon svg { width:14px;height:14px; }
    :host([data-rcs-ui=messages]) .field > .icon[aria-label="Search"] { height:28px; }
    :host([data-rcs-ui=messages]) .field > .icon[aria-label="Search"] svg { width:18px;height:18px; }
    :host([data-rcs-ui=messages]) .field > .room-filter-toggle,:host([data-rcs-ui=messages]) .field > .room-date-toggle { width:26px;height:26px; }
    :host([data-rcs-ui=messages]) .room-filter-toggle svg,:host([data-rcs-ui=messages]) .room-date-toggle svg { width:16px;height:16px; }
    :host([data-rcs-ui=messages]) .field input { flex:1;width:0;font:var(--rcs-row-title-font,var(--font-12,12px/1.5 var(--font-sans,Arial,sans-serif))); }

    :host([data-header-search]) .bar,:host([data-header-search][data-rcs-compact]) .bar { height:var(--rcs-native-header-height,52px);min-height:0;padding:6px 8px;gap:6px; }
    :host([data-header-search]) .room-search-back { flex:0 0 28px;width:28px;height:32px;padding:4px;border:0;border-radius:50%;background:transparent;color:var(--rcs-muted); }
    .room-search-back:hover { background:var(--rcs-hover); }
    :host([data-header-search]) .field { height:clamp(28px,calc(var(--rcs-native-header-height,52px) - 12px),40px); }
    :host([data-header-search]) .field input { height:100%;max-height:100%; }
    .room-coverage[hidden] { display:none; }
    :host([data-rcs-ui=message-trigger]) .icon[aria-expanded=true] { color:var(--rcs-accent);background:color-mix(in srgb,var(--rcs-accent) 10%,var(--rcs-bg)); }
    @media(prefers-color-scheme:dark) { :host { --rcs-bg:var(--color-neutral-background,#0e1113); --rcs-soft:var(--color-neutral-background-weak,#181c1f); --rcs-text:var(--color-neutral-content-strong,#eef1f3); --rcs-muted:var(--color-neutral-content-weak,#a0b0b5); --rcs-line:var(--color-neutral-border-weak,#30383c); --rcs-hover:var(--color-neutral-background-hover,#2a3236); } }
    @media(prefers-reduced-motion:no-preference) { .result,.icon { transition:background 100ms; } }
  `;
