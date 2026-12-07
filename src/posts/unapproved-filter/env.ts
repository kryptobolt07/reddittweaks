import type { UnapprovedFilter } from './controller';

export const env = {} as {
  M: RTPostModel;
  primary: UnapprovedFilter | null;
  compactNumber: Intl.NumberFormat;
};
