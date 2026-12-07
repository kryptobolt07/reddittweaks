/* Page and model handles the former single-file script read once at load. */
export interface OwnRemovalEnv {
  N: typeof RTNativeRemoval;
  R: NonNullable<typeof globalThis.RTRemovalModel>;
}

// Assigned by the entry module after its run guard, exactly where the script read them before.
export const env = {} as OwnRemovalEnv;
