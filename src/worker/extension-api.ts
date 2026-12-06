// Firefox's browser namespace supplies Promise APIs for its event background.
export const chrome = globalThis.browser || globalThis.chrome;
