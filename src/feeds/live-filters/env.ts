// Runtime values the original IIFE captured once at boot; the entry assigns them before any code runs.
export interface LiveFiltersEnv {
  filters: any;
  sheet: any;
}

export const env = {} as LiveFiltersEnv;
