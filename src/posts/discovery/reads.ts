import { env } from './env';

export function redditRead(parameters?, signal?) {
  const channel = crypto.randomUUID(),
    id = crypto.randomUUID();
  let timer;
  return new Promise((resolve, reject) => {
    const finish = (error?, result?) => {
      clearTimeout(timer);
      document.removeEventListener('rt-post-response', receive);
      signal?.removeEventListener('abort', cancel);
      error ? reject(error) : resolve(result);
    };
    const cancel = () => {
      document.dispatchEvent(
        new CustomEvent('rt-post-request', { detail: JSON.stringify({ channel, id, action: 'cancel' }) })
      );
      finish(Error('Post request cancelled.'));
    };
    const receive = (event?) => {
      let response;
      try {
        response = JSON.parse(event.detail);
      } catch {
        return;
      }
      if (response.channel !== channel || response.id !== id) return;
      finish(response.ok ? null : Error(response.error || 'Public posts could not be loaded.'), response);
    };
    document.addEventListener('rt-post-response', receive);
    signal?.addEventListener('abort', cancel, { once: true });
    timer = setTimeout(
      () => {
        document.dispatchEvent(
          new CustomEvent('rt-post-request', { detail: JSON.stringify({ channel, id, action: 'cancel' }) })
        );
        finish(Error('Public posts took too long to load. Try again.'));
      },
      parameters.action === 'removal-public' ||
        parameters.action === 'removal-public-profile' ||
        parameters.action === 'blocked-probe' ||
        parameters.action === 'blocked-profile-page' ||
        parameters.action === 'blocked-thread-items' ||
        ((parameters.action === 'render-card' || parameters.action === 'status') && parameters.anonymous) ||
        (parameters.action === 'profile' && (parameters.stream === 'public' || parameters.kind !== 'comment'))
        ? 27000
        : 12000
    );
    if (signal?.aborted) {
      cancel();
      return;
    }
    document.dispatchEvent(
      new CustomEvent('rt-post-request', { detail: JSON.stringify({ channel, id, ...parameters }) })
    );
  });
}

export async function archiveRead(parameters?) {
  let timer;
  try {
    const response = await Promise.race([
      chrome.runtime.sendMessage({ scope: 'rt-posts', ...parameters, pageUrl: location.href }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Archive request took too long. Try again.')), 16000);
      })
    ]);
    if (!response?.ok)
      throw Object.assign(Error(response?.error || 'Archive unavailable.'), {
        code: response?.code,
        retryAt: response?.retryAt
      });
    return response;
  } catch (error) {
    if (/took too long/.test(error.message)) error.code = 'timeout';
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function settingsRead() {
  // The document_start guard already asked the worker; reuse that answer once.
  const early = !env.earlySettingsUsed && globalThis.RTProfileNoticeGuard?.settings;
  env.earlySettingsUsed = true;
  if (early) {
    try {
      const response = await early;
      if (response?.ok && response.settings) return { [env.key]: response.settings };
    } catch {}
  }
  const response = await (globalThis.RTCore?.settings.getResponse() ||
    archiveRead({ action: 'get-settings' }));
  return { [env.key]: response.settings };
}
