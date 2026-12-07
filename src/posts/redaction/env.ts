/* Page and feed-filter models the former single-file dialog read once at load. */
import type { RedactionModelApi } from './types';

export interface RedactionEnv {
  X: RedactionModelApi;
  F: RTFeedFiltersApi;
}

// Assigned by the entry module after its run guard, exactly where the script read them before.
export const env = {} as RedactionEnv;
