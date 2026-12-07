export function styleProfileTab(tab: HTMLElement, selected: boolean) {
  tab.toggleAttribute('faceplate-tab-selected', selected);
  for (const name of ['bg-secondary-background-selected', '!text-neutral-content-strong', 'tab-selected'])
    tab.classList.toggle(name, selected);
  if (selected) {
    tab.setAttribute('aria-current', 'page');
    tab.style.backgroundColor = 'var(--color-secondary-background-selected)';
  }
  // Reddit's tab group writes this inline on every unselected tab, so hovering paints nothing and only a
  // press shows its overlay: a clicked tab is not left highlighted while its activity loads.
  else {
    tab.removeAttribute('aria-current');
    tab.style.backgroundColor = 'transparent';
  }
  tab.tabIndex = selected ? 0 : -1;
}

export function selectProfileTab(tab: HTMLElement) {
  const group = tab.parentElement!,
    index = tab.slot.slice(5);
  for (const link of group.querySelectorAll<HTMLElement>(':scope > a')) styleProfileTab(link, link === tab);
  group.setAttribute('pageindex', index);
  const panel = group.nextElementSibling;
  if (panel?.matches('faceplate-tabpanel')) panel.setAttribute('pageindex', index);
}
