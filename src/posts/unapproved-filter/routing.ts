import { moderationCommunity } from '../page-tool-policy';
import { PARAM, VALUE } from './constants';

export const feedRoute = (path = location.pathname) => moderationCommunity(path);
export const requested = () => new URLSearchParams(location.search).get(PARAM) === VALUE;
export function setParam(on: boolean) {
  const url = new URL(location.href);
  if (on) url.searchParams.set(PARAM, VALUE);
  else url.searchParams.delete(PARAM);
  // Reddit's router reloads on a replaceState to the unchanged address (contract F3).
  const next = url.pathname + url.search + url.hash;
  if (next === location.pathname + location.search + location.hash) return;
  try {
    history.replaceState(history.state, '', next);
  } catch {}
}
