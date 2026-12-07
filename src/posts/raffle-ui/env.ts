export interface RaffleEnv {
  M: NonNullable<typeof RTPostModel>;
  R: NonNullable<typeof RTRaffleModel>;
  F: NonNullable<typeof RTFeedFilters>;
}

export const env = {} as RaffleEnv;
