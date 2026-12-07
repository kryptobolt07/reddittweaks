export const PARAM = 'rt_mod',
  VALUE = 'unapproved',
  STATUS_TTL = 600000,
  MAX_STATUS = 50,
  MAX_ITEMS = 1000;
// Archive source bounds (spec B8): three Arctic Shift pages of 100, last 7 days, 100 IDs per Reddit status read.
export const ARCHIVE_PAGES = 3,
  ARCHIVE_DAYS = 7,
  STATUS_BATCH = 100;
// Reddit's removed_by_category for a post held by AutoModerator or Reddit's filters and not yet approved.
export const AWAITING = new Set(['automod_filtered', 'reddit']);
export const awaitingCategory = (category: unknown) => typeof category === 'string' && AWAITING.has(category);
export const hiddenAttr = 'data-rt-unapproved-hidden',
  MENU_ATTR = 'data-rt-unapproved-menu';
export const NOTES = Object.freeze({
  modqueue: 'From your mod queue',
  archive: 'From Arctic Shift · last 7 days'
});
