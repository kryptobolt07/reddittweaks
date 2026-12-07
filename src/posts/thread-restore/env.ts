// Runtime model reference captured once at boot; the entry assigns it before ThreadRestore runs.
export interface ThreadRestoreEnv {
  M: NonNullable<typeof RTPostModel>;
}

export const env = {} as ThreadRestoreEnv;
