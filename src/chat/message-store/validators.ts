// The entry captures the validators when the shared message script is available.
export const messageStoreEnv = {} as {
  ownerOK: typeof RCSMessageShared.ownerOK;
  previewURL: typeof RCSMessageShared.previewURL;
};
