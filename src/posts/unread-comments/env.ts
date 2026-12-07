// Runtime model references captured once at boot; the entry assigns them before Controller runs.
export interface UnreadCommentsEnv {
  Model: NonNullable<typeof RTThreadVisitsModel>;
  PostModel: typeof RTPostModel;
  ErgonomicsModel: typeof RTCommentErgonomicsModel;
}

export const env = {} as UnreadCommentsEnv;
