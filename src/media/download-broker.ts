interface DownloadInput {
  url?: unknown;
  filename?: unknown;
}

interface DownloadRequest {
  scope?: string;
  files?: DownloadInput[];
}

interface DownloadOptions {
  url: string;
  filename: string;
  conflictAction: 'uniquify';
  saveAs: false;
}

interface DownloadBrokerModel {
  safeFilename(value: string, fallback: string): string;
  safeDownloadUrl(value: unknown): string;
  isRedditPage(value: string): boolean;
  MAX_FILES: number;
}

declare var RTDownloadBroker: object | undefined;

(() => {
  'use strict';
  const Model = globalThis.RTDownloadModel as DownloadBrokerModel;
  function cleanFilename(value: unknown) {
    if (
      typeof value !== 'string' ||
      !value ||
      value.length > 240 ||
      /[\\/]/.test(value) ||
      /[\u0000-\u001f\u007f]/.test(value)
    )
      return '';
    return Model.safeFilename(value, '');
  }
  function startDownload(options: DownloadOptions) {
    return new Promise<number>((resolve, reject) => {
      let settled = false;
      const finish = (id: number | null | undefined, error?: unknown) => {
        if (settled) return;
        settled = true;
        if (error) reject(error);
        else if (Number.isInteger(id) && id! > 0) resolve(id!);
        else reject(Error('The browser did not start the download.'));
      };
      const callback = (id?: number) => {
        const error = chrome.runtime.lastError;
        finish(id, error ? Error(error.message || 'Unable to download this media.') : null);
      };
      try {
        const result = (
          chrome.downloads!.download as (
            options: DownloadOptions,
            callback: (id?: number) => void
          ) => Promise<number> | number | undefined
        )(options, callback);
        if (result && typeof (result as Promise<number>).then === 'function')
          (result as Promise<number>).then(
            (id) => finish(id),
            (error) => finish(null, error)
          );
        else if (result !== undefined) finish(result as number);
      } catch (error) {
        finish(null, error);
      }
    });
  }
  async function downloadOne(file?: DownloadInput | null) {
    const url = Model.safeDownloadUrl(file?.url);
    const filename = cleanFilename(file?.filename);
    if (!url || !filename) throw Error('Invalid media download.');
    if (!chrome.downloads?.download) throw Error('Downloads are unavailable.');
    return startDownload({ url, filename, conflictAction: 'uniquify', saveAs: false });
  }
  async function handle(message: DownloadRequest, sender: RTMessageSender) {
    if (sender?.id !== chrome.runtime.id || (sender.frameId ?? 0) !== 0) throw Error('Invalid sender');
    if (!Model.isRedditPage(sender.url || sender.tab?.url || '')) throw Error('Invalid message origin');
    if (!Array.isArray(message.files) || !message.files.length || message.files.length > Model.MAX_FILES)
      throw Error('Invalid media download.');
    const files = [];
    for (const file of message.files) {
      try {
        files.push({ ok: true, id: await downloadOne(file) });
      } catch (error) {
        files.push({
          ok: false,
          error: (error as Error | undefined)?.message || 'Unable to download this media.'
        });
      }
    }
    return { ok: files.every((file) => file.ok), files };
  }
  globalThis.RTDownloadBroker = Object.freeze({ handle, cleanFilename, downloadOne, startDownload });
  const onMessage = (
    message: DownloadRequest | null | undefined,
    sender: RTMessageSender,
    respond: (result: unknown) => void
  ) => {
    if (message?.scope !== 'rt-download') return;
    handle(message, sender).then(
      (value) => respond(value),
      (error) =>
        respond({
          ok: false,
          error: (error as Error | undefined)?.message || 'Unable to download this media.'
        })
    );
    return true;
  };
  if (globalThis.RTBackground) globalThis.RTBackground.register('rt-download', onMessage);
  else chrome.runtime.onMessage.addListener(onMessage);
})();
