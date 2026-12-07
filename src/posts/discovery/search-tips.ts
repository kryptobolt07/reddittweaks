import { env } from './env';
import { commentFieldsAll, postFieldsAll } from './constants';
import { make } from './dom-helpers';
import { pageRoute } from './route-identity';

type Field = HTMLInputElement | HTMLTextAreaElement;
type E = Element;

export function tipsTarget(event: Event): { input: Field; fields: readonly string[] } | null {
  const path = event.composedPath() as E[],
    field = path[0] as Field | undefined;
  if (!field?.matches?.('input,textarea')) return null;
  if (path.some((node) => node.matches?.('.rt-sra-cs-field')))
    return { input: field, fields: commentFieldsAll };
  if (!path.some((node) => node.matches?.('reddit-search-large'))) return null;
  const comments = new URLSearchParams(location.search).get('type') === 'comments';
  if (document.querySelector('[data-rt-ui="archive-subreddit"],[data-rt-ui="archive-search"]'))
    return { input: field, fields: comments ? commentFieldsAll : [...postFieldsAll] };
  if (pageRoute()?.kind === 'profile')
    return { input: field, fields: comments ? ['body', 'subreddit', 'author'] : postFieldsAll };
  return null;
}

export function closeTips(focus?: boolean) {
  if (!env.tipsCard) return;
  const { card, input, cleanup } = env.tipsCard;
  env.tipsCard = null;
  cleanup();
  card.remove();
  if (focus) input.focus({ preventScroll: true });
}

export function openTips({ input, fields }: { input: Field; fields: readonly string[] }) {
  closeTips(false);
  const data = globalThis.RCSCore?.searchTips?.({ fields });
  if (!data) return;
  const card = make('div', 'rt-tips-card');
  card.dataset.rtUi = 'search-tips';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', 'Search tips');
  const head = make('div', 'rt-tips-head');
  head.append(make('span', 'rt-tips-title', 'Search tips'), make('span', 'rt-tips-key', 'Esc to close'));
  card.append(head);
  const list = make('div', 'rt-tips-list');
  list.setAttribute('role', 'menu');
  for (const tip of data.tips) {
    const row = make('button', 'rt-tips-row');
    row.type = 'button';
    row.setAttribute('role', 'menuitem');
    row.dataset.rtTip = tip.example;
    row.title = 'Use: ' + tip.example;
    row.append(
      make('code', 'rt-tips-syntax', tip.syntax),
      make('span', 'rt-tips-meaning', tip.meaning),
      make('code', 'rt-tips-example', tip.example)
    );
    row.addEventListener('click', (event) => {
      event.preventDefault();
      closeTips(false);
      input.value = tip.example;
      input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      input.focus({ preventScroll: true });
      input.setSelectionRange?.(tip.example.length, tip.example.length);
    });
    list.append(row);
  }
  card.append(list, make('p', 'rt-tips-note', data.note));
  document.body.append(card);
  const box = input.getBoundingClientRect(),
    width = card.getBoundingClientRect().width || 400;
  card.style.left = Math.max(8, Math.min(box.left, innerWidth - width - 8)) + 'px';
  card.style.top =
    Math.min(box.bottom + 8, Math.max(8, innerHeight - card.getBoundingClientRect().height - 8)) + 'px';
  const rows = () => [...list.querySelectorAll<HTMLButtonElement>('.rt-tips-row')];
  const keys = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeTips(true);
      return;
    }
    if (!card.contains(event.composedPath()[0] as Node)) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const all = rows(),
        at = all.indexOf(document.activeElement as HTMLButtonElement);
      all[(at + (event.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
    }
  };
  const outside = (event: PointerEvent) => {
    if (!event.composedPath().includes(card)) closeTips(false);
  };
  const away = () => closeTips(false);
  document.addEventListener('keydown', keys, true);
  document.addEventListener('pointerdown', outside, true);
  addEventListener('scroll', away, { passive: true, once: true });
  addEventListener('resize', away, { once: true });
  env.tipsCard = {
    card,
    input,
    cleanup: () => {
      document.removeEventListener('keydown', keys, true);
      document.removeEventListener('pointerdown', outside, true);
      removeEventListener('scroll', away);
      removeEventListener('resize', away);
    }
  };
  rows()[0]?.focus({ preventScroll: true });
}
