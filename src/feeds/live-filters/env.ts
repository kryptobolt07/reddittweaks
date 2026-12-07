// Runtime values the original IIFE captured once at boot; the entry assigns them before any code runs.
export interface LiveFiltersEnv {
  filters: NonNullable<typeof RTFeedFilters>;
  sheet: NonNullable<typeof RTFeedSheet>;
}

export const env = {} as LiveFiltersEnv;
