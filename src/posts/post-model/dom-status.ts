// Reddit's deletion evidence. Current markup shows notices ("Comment deleted by
// user", "[ Removed by moderator ]" titles, a removal banner); older markup
// used [deleted]/[removed]. Notices of nested replies never count.
export const deletedNotice = /^(?:\[deleted\]|comment deleted by user|\[\s*deleted by user\s*\])$/i,
  removedNotice = /^(?:\[removed\]|comment removed by moderator|\[\s*removed by (?:moderator|reddit)\s*\])$/i;
export const noticeStatus = (text: unknown) => {
  const value = String(text || '').trim();
  return deletedNotice.test(value) ? 'deleted' : removedNotice.test(value) ? 'removed' : '';
};
// The item's own notice paragraph: only the first non-empty paragraph of its own
// body counts, so user text that is exactly "[removed]" in a later paragraph (or
// in a nested reply) is never mistaken for Reddit's notice.
export const itemSelector = 'shreddit-comment,shreddit-profile-comment,shreddit-post';
export const isComment = (node?: Element | null) =>
  node?.matches?.('shreddit-comment,shreddit-profile-comment');
export function* ownElements(node: Element | null | undefined, selector: string, skip = '') {
  const blocked = skip
    ? itemSelector + ',#comment-children,[slot="children"],' + skip
    : itemSelector + ',#comment-children,[slot="children"]';
  const pending = [node?.firstElementChild];
  while (pending.length) {
    const element = pending.pop();
    if (!element) continue;
    if (element.nextElementSibling) pending.push(element.nextElementSibling);
    if (element.matches(blocked)) continue;
    if (element.matches(selector)) yield element;
    if (element.firstElementChild) pending.push(element.firstElementChild);
  }
}
export function noticeParagraph(node: Element | null | undefined) {
  for (const p of ownElements(
    node,
    'p',
    'summary,[slot="actionRow"],[slot="commentMeta"],[data-rt-recovered-text]'
  )) {
    const text = p.textContent!.trim();
    if (text) return noticeStatus(text) ? p : null;
  }
  return null;
}
export function domStatus(node: Element | null | undefined, paragraph = noticeParagraph(node)) {
  if (!node?.querySelectorAll) return '';
  const flag = (name: string) => node.hasAttribute(name) && node.getAttribute(name) !== 'false',
    state = (node.getAttribute('item-state') || '').toLowerCase(),
    title = noticeStatus(node.getAttribute('post-title'));
  const notice = noticeStatus(paragraph?.textContent);
  // The post banner has different wording for author and moderator deletion.
  const bannerText = isComment(node)
    ? ''
    : [...ownElements(node, '[slot="post-removed-banner"]')]
        .map((el) => el.textContent!.replace(/\s+/g, ' ').trim())
        .join(' ');
  const banner = bannerText
    ? /\bdeleted\b/i.test(bannerText) && !/\bremoved\b/i.test(bannerText)
      ? 'deleted'
      : 'removed'
    : '';
  if (
    ((flag('deleted') || flag('is-comment-deleted')) && notice !== 'removed') ||
    state === 'deleted' ||
    notice === 'deleted' ||
    title === 'deleted' ||
    banner === 'deleted'
  )
    return 'deleted';
  if (
    flag('removed') ||
    state === 'removed' ||
    banner === 'removed' ||
    notice === 'removed' ||
    title === 'removed'
  )
    return 'removed';
  return '';
}
