import { controlLabel } from './dependencies';
import { env } from './env';

// One line in place of the row's description, with the setting it names as a link.
export function unsupportedNote(
  row: HTMLElement,
  control: HTMLElement,
  [before, target, after = '']: [string, string?, string?]
) {
  let note = row.querySelector<HTMLElement>('.unsupported-note');
  if (!note) {
    note = document.createElement('p');
    note.className = 'unsupported-note';
    note.id = control.id + '-unsupported';
    for (const p of row.querySelectorAll<HTMLElement>('.setting-copy>p')) p.hidden = true;
    row.querySelector('.setting-copy')!.append(note);
    control.setAttribute('aria-describedby', note.id);
  }
  const text = before + (target ? controlLabel(document.getElementById(target)) : '') + after;
  if (note.textContent === text) return;
  note.replaceChildren(before);
  if (target) {
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'permission-link conflict-link';
    link.dataset.jumpTarget = target;
    link.textContent = controlLabel(document.getElementById(target));
    note.append(link, after);
  }
}

// Covered by the archive in part, with nothing to switch: a chip stands in the switch's place.
export function partlyChip(row: HTMLElement, control: HTMLElement, limit: string, shown: boolean) {
  let chip = row.querySelector<HTMLElement>('.partly-chip');
  if (shown && !chip) {
    chip = document.createElement('span');
    chip.className = 'partly-chip';
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'),
      path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    svg.setAttribute('viewBox', '0 0 20 20');
    svg.setAttribute('aria-hidden', 'true');
    path.setAttribute('d', 'M10 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16Zm0 2v12a6 6 0 0 0 0-12Z');
    svg.append(path);
    chip.append(svg, 'Partly');
    control.after(chip);
  }
  if (chip) {
    chip.hidden = !shown;
    chip.title = limit;
  }
  control.hidden = shown;
}

export function syncUnsupported() {
  if (env.signedOutReads) return;
  for (const [id, part] of Object.entries(env.ARCHIVE_PART)) {
    const control = document.getElementById(id) as HTMLInputElement,
      row = control?.closest<HTMLElement>('.setting-row');
    if (!row || control.classList.contains('is-unavailable')) continue;
    const parent = document.getElementById(row.dataset.requires!) as HTMLInputElement | null,
      missing = part.needs.find(
        (need) => !(document.getElementById(need) as HTMLInputElement | null)?.checked
      );
    const usable = Boolean(part.usable && !missing && parent?.checked);
    unsupportedNote(
      row,
      control,
      missing ? ['Needs ', missing, '.'] : (part.say as [string, string?, string?])
    );
    partlyChip(row, control, part.limit, !missing && !part.usable);
    row.classList.toggle('is-inactive', Boolean(missing) || !parent?.checked);
    control.classList.toggle('is-partial', usable);
    control.title = usable ? part.limit : '';
    control.checked = usable && Boolean(env.storedSignedOut[control.dataset.setting!]);
    if (usable && control.dataset.ready === '1') control.disabled = false;
    else control.disabled = true;
    if (usable) control.removeAttribute('aria-disabled');
    else control.setAttribute('aria-disabled', 'true');
    control.dataset.usable = String(usable);
  }
}

export function installPlatform() {
  // Standardized platform detection across CSS and JS: true touch-primary devices only.
  env.touchQuery = globalThis.matchMedia?.('(hover: none) and (pointer: coarse)');
  env.isTouch = Boolean(env.touchQuery?.matches);
  env.isFirefox = Boolean(
    (globalThis.browser?.runtime as { getBrowserInfo?: unknown } | undefined)?.getBrowserInfo
  );
  env.activeDevice = env.isTouch ? 'touch' : 'mouse';
  // Each image search site beside its switch, with its own icon.
  for (const row of document.querySelectorAll<HTMLElement>('.setting-row[data-site]')) {
    const src = globalThis.RTSearchIcons?.[row.dataset.site!];
    if (!src) continue;
    const img = document.createElement('img');
    img.className = 'site-icon';
    img.alt = '';
    img.width = img.height = 24;
    img.src = src;
    row.prepend(img);
  }
  for (const el of document.querySelectorAll<HTMLElement>('[data-device]'))
    el.hidden = el.dataset.device !== env.activeDevice;
  // Settings that read Reddit signed out, in a browser without signed-out sessions (Firefox): what is stored stays as it
  // is, and the rows say what the archive can do instead (docs/popup-settings-spec.md, S8–S14).
  env.signedOutReads = Boolean(
    globalThis.HTMLIFrameElement && 'credentialless' in HTMLIFrameElement.prototype
  );
  env.isUnsupported = (el: Element | null | undefined) =>
    !env.signedOutReads && Boolean(el?.closest?.('[data-chromium-only]'));
  env.storedSignedOut = {};
  env.here = env.isFirefox ? 'Firefox' : 'this browser';
  // The archive's part of each row: what it needs, one short line for what it then does, and its limit (a tooltip).
  env.ARCHIVE_PART = {
    'blocked-profiles': {
      needs: ['archive-discovery'],
      usable: true,
      say: ['Opens their archived profile.'],
      limit: 'In ' + env.here + ' this can’t tell a block from an account that no longer exists.'
    },
    'blocked-authors': {
      needs: ['archive-discovery', 'restore-deleted-content'],
      say: ['Through ', 'restore-deleted-content', '.'],
      limit: 'In ' + env.here + ' the archive can’t tell a block from a deletion.'
    },
    'signed-out-search': {
      needs: ['archive-discovery'],
      say: ['Archived comments, sorted by New.'],
      limit: 'In ' + env.here + ' only comments the archive has, on profiles sorted by New.'
    }
  };
  if (env.isTouch) {
    for (const option of document.querySelectorAll<HTMLElement>('[data-touch-label]')) {
      option.textContent = option.dataset.touchLabel!;
      if (option.dataset.touchShort) option.dataset.short = option.dataset.touchShort;
    }
    for (const desc of document.querySelectorAll<HTMLElement>('[data-touch-desc]'))
      desc.textContent = desc.dataset.touchDesc!;
  }
}
