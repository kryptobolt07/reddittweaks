/* Visual Search feature handlers: queries, related, post resolution, uploads, video and downloads. */
import {
  ALLOWED_IMAGE_TYPES,
  CACHE_TTL_MS,
  MAX_HTML_BYTES,
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  MISS_TTL_MS,
  REDDIT_IMAGE_HOSTS,
  RELATED_TIMEOUT_MS,
  UPLOAD_TIMEOUT_MS,
  VIDEO_TIMEOUT_MS,
  VisualMessage,
  VisualResult,
  api,
  base64ToBytes,
  bytesToBase64,
  dedupeRead,
  env,
  fail,
  fetchInfini,
  getCached,
  readBoundedBytes,
  sha256Hex,
  withSlot
} from './visual-search-http';
export async function runQuery(message: VisualMessage): Promise<VisualResult> {
  const kind = ['search', 'subreddit', 'user', 'popular', 'view', 'upload'].includes(message.kind!)
    ? message.kind!
    : '';
  if (!kind) return fail('Unsupported visual search mode.', 'invalid-request');
  const pageRaw = Number.parseInt(message.page as string, 10);
  const page = Number.isInteger(pageRaw) && pageRaw >= 1 && pageRaw <= env.Model.MAX_PAGE ? pageRaw : 1;
  const filters =
    kind === 'view' ? env.Model.normalizeFilters(null) : env.Model.normalizeFilters(message.filters);
  const spec = {
    kind,
    target: message.target || message.slug || message.viewId || message.uuid || '',
    filters,
    page
  };
  const endpoint = env.Model.buildEndpoint(spec);
  if (!endpoint) return fail('Invalid visual search query.', 'invalid-request');

  const key = env.Model.cacheKey(spec);
  if (!message.force) {
    const hit = getCached(key);
    if (hit) return { ...hit, cached: true };
  }

  return dedupeRead('q:' + key, async (cacheResult) => {
    const accept = kind === 'user' ? 'text/vnd.turbo-stream.html, text/html' : 'text/vnd.turbo-stream.html';
    const first = await fetchInfini(
      endpoint,
      { method: 'GET', headers: { Accept: accept } },
      { force: Boolean(message.force), maxBytes: MAX_HTML_BYTES }
    );
    if (first.early) return first.early;

    let { response, text } = first;
    if (response.status === 204) {
      const result = {
        ok: true,
        items: [],
        skippedCount: 0,
        page,
        hasMore: false,
        nextPage: 0,
        endpointKind: kind,
        filterable: kind !== 'view',
        cached: false
      };
      cacheResult(key, result);
      return result;
    }
    if (!response.ok) {
      return fail('Visual search returned HTTP ' + response.status + '.', 'http-error', {
        status: response.status
      });
    }

    if (text == null) return fail('Visual search response exceeded the size limit.', 'invalid-response');

    // /view/<uuid> can 301-redirect to /view/<slug>-<uuid> without preserving .turbo_stream; retry once on the canonical turbo stream.
    if (kind === 'view' && !text.includes('grid-cell')) {
      const canonical = env.Model.parseViewUrl(response.url);
      if (canonical && canonical !== spec.target && !String(response.url || '').includes('.turbo_stream')) {
        const retryUrl = env.Model.buildEndpoint({ kind: 'view', target: canonical, page });
        if (retryUrl) {
          const second = await fetchInfini(
            retryUrl,
            { method: 'GET', headers: { Accept: 'text/vnd.turbo-stream.html' } },
            { force: Boolean(message.force), maxBytes: MAX_HTML_BYTES }
          );
          if (second.text != null) text = second.text;
        }
      }
    }

    const parsed = env.Model.parseGridCells(text, page);
    let items = parsed.items;
    if (filters.mediaType === 'videos') items = items.filter((it) => it.isVideo && !it.isGif);
    else if (filters.mediaType === 'gifs') items = items.filter((it) => it.isGif);
    else if (filters.mediaType === 'images') items = items.filter((it) => !it.isVideo);
    const paging = { hasMore: parsed.hasMore, nextPage: parsed.nextPage };
    const result = {
      ok: true,
      items,
      skippedCount: parsed.skippedCount,
      page,
      hasMore: paging.hasMore,
      nextPage: paging.nextPage,
      endpointKind: kind,
      filterable: kind !== 'view',
      cached: false
    };
    cacheResult(key, result);
    return result;
  });
}

export async function runRelated(message: VisualMessage): Promise<VisualResult> {
  const query = String(message.query || '')
    .trim()
    .slice(0, 200);
  if (!query) return { ok: true, items: [] };
  const endpoint = env.Model.buildEndpoint({ kind: 'related', query });
  if (!endpoint) return { ok: true, items: [] };
  const key = 'rel|' + query.toLowerCase();
  const hit = getCached(key);
  if (hit) return { ...hit, cached: true };

  return dedupeRead(key, async (cacheResult) => {
    const res = await fetchInfini(
      endpoint,
      { method: 'GET', headers: { Accept: 'text/vnd.turbo-stream.html, application/json, text/html' } },
      { timeoutMs: RELATED_TIMEOUT_MS, maxBytes: 250_000 }
    );
    if (res.early) return { ok: true, items: [] };
    const { response, text } = res;
    if (!response.ok || response.status === 204) return { ok: true, items: [] };
    const items = env.Model.parseSuggestions(text || '', query, 12);
    const out = { ok: true, items, cached: false };
    cacheResult(key, out);
    return out;
  });
}

export async function runAutocomplete(message: VisualMessage): Promise<VisualResult> {
  const query = String(message.query || '')
    .trim()
    .slice(0, 200);
  if (!query) return { ok: true, items: [] };
  const endpoint = env.Model.buildEndpoint({ kind: 'autocomplete', query });
  if (!endpoint) return { ok: true, items: [] };
  const key = 'ac|' + query.toLowerCase();
  const hit = getCached(key);
  if (hit) return hit;

  return dedupeRead(key, async (cacheResult) => {
    const res = await fetchInfini(
      endpoint,
      { method: 'GET', headers: { Accept: 'text/vnd.turbo-stream.html, application/json, text/html' } },
      { timeoutMs: RELATED_TIMEOUT_MS, maxBytes: 150_000 }
    );
    if (res.early) return { ok: true, items: [] };
    const { response, text } = res;
    if (!response.ok || response.status === 204) return { ok: true, items: [] };
    const items = env.Model.parseSuggestions(text || '', query, 8);
    const out = { ok: true, items };
    cacheResult(key, out);
    return out;
  });
}

export async function resolvePost(message: VisualMessage): Promise<VisualResult> {
  const sub = String(message.subreddit || '')
    .replace(/^r\//i, '')
    .trim()
    .toLowerCase();
  const postId = String(message.postId || '')
    .replace(/^t3_/i, '')
    .trim()
    .toLowerCase();
  const endpoint = env.Model.buildEndpoint({ kind: 'permalink', subreddit: sub, postId });
  if (!endpoint) return fail('Invalid Reddit post reference.', 'invalid-request');

  const key = 'post|' + sub + '|' + postId;
  if (!message.force) {
    const hit = getCached(key);
    if (hit) return { ...hit, cached: true };
  }

  return dedupeRead(key, async (cacheResult) => {
    let res = await fetchInfini(endpoint, { method: 'HEAD' }, { force: Boolean(message.force) });
    if (!res.early && (res.response.status === 405 || res.response.status === 501)) {
      res = await fetchInfini(
        endpoint,
        { method: 'GET', headers: { Accept: 'text/html' } },
        { force: Boolean(message.force) }
      );
    }
    if (res.early) return res.early;
    const { response } = res;
    const viewId = env.Model.parseViewUrl(response.url);
    if (viewId) {
      const result = { ok: true, indexed: true, viewId, cached: false };
      cacheResult(key, result, CACHE_TTL_MS);
      return result;
    }
    if (response.status === 404 || response.ok) {
      const result = { ok: true, indexed: false, cached: false };
      cacheResult(key, result, MISS_TTL_MS);
      return result;
    }
    return fail('Could not check this post on infini.wtf (HTTP ' + response.status + ').', 'http-error', {
      status: response.status
    });
  });
}

export async function checkImageQuery(message: VisualMessage): Promise<VisualResult> {
  const hash = String(message.hash || '')
    .trim()
    .toLowerCase();
  const endpoint = env.Model.buildEndpoint({ kind: 'image-query', hash });
  if (!endpoint) return fail('Invalid image hash.', 'invalid-request');

  return withSlot(async () => {
    const res = await fetchInfini(
      endpoint,
      { method: 'GET', headers: { Accept: 'application/json' } },
      { force: Boolean(message.force), maxBytes: 100_000 }
    );
    if (res.early) return res.early;
    const { response, text } = res;
    if (response.status === 404) return { ok: true, exists: false, hasEmbedding: false, uuid: '' };
    if (!response.ok) {
      return fail('Could not check upload status (HTTP ' + response.status + ').', 'http-error', {
        status: response.status
      });
    }
    if (text == null) return fail('Upload status response too large.', 'invalid-response');
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      return fail('Unreadable upload status response.', 'invalid-response');
    }
    const uuid = typeof json?.uuid === 'string' && env.Model.UUID_RE.test(json.uuid) ? json.uuid : '';
    return {
      ok: true,
      exists: Boolean(uuid || json?.id != null || json?.has_embedding != null),
      hasEmbedding: json?.has_embedding === true && Boolean(uuid),
      uuid
    };
  });
}

export function safePostStill(value: unknown): URL | null {
  try {
    const url = new URL(String(value || '').replace(/&amp;/gi, '&'));
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    const youtube =
      url.hostname === 'i.ytimg.com' && /^\/vi\/[A-Za-z0-9_-]{11}\/hqdefault\.jpg$/.test(url.pathname);
    return REDDIT_IMAGE_HOSTS.has(url.hostname) || youtube ? url : null;
  } catch {
    return null;
  }
}

export async function fetchStill(message: VisualMessage): Promise<VisualResult> {
  const url = safePostStill(message.url);
  const error = 'Couldn’t read this post’s picture. Save it and search with the file instead.';
  if (!url) return fail(error, 'invalid-request');
  if (!(await hostAccess(url.origin + '/*'))) {
    return fail(
      'Reddit Tweaks needs access to the post’s image host. Open the extension popup, turn Visual search off and on, and choose Allow.',
      'permission-required'
    );
  }

  return withSlot(async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);
    try {
      const response = await fetch(url.href, {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
        signal: controller.signal
      });
      if (!response.ok) return fail(error, 'reddit-image-error');
      const type = String(response.headers.get('Content-Type') || '')
        .split(';', 1)[0]
        .trim()
        .toLowerCase();
      const mimeType = type === 'image/jpg' ? 'image/jpeg' : type;
      if (!ALLOWED_IMAGE_TYPES.has(mimeType)) return fail(error, 'reddit-image-error');
      const bytes = await readBoundedBytes(response, controller, MAX_IMAGE_BYTES);
      if (!bytes?.byteLength)
        return fail('Post image is empty or exceeds the 10 MB visual search limit.', 'invalid-request');
      return { ok: true, base64: bytesToBase64(bytes), mimeType };
    } catch {
      return fail(error, 'reddit-image-error');
    } finally {
      clearTimeout(timer);
    }
  });
}

// A short-lived public address of an uploaded picture: infini.wtf's page for the upload links it, signed for a few
// minutes on its storage. Reverse search sites are given it so they can search a video's frame.
export const ADDRESS_POLLS = 20;
export const UPLOAD_STORE = /^https:\/\/ai-scroller-user-uploads\.s3\.[a-z0-9-]+\.amazonaws\.com\//;
export async function uploadAddress(message: VisualMessage): Promise<VisualResult> {
  const uuid = String(message.uuid || ''),
    hash = String(message.hash || '').toLowerCase();
  if (!env.Model.UUID_RE.test(uuid)) return fail('Invalid upload.', 'invalid-request');
  return dedupeRead('upload-address:' + uuid + ':' + hash, () => readUploadAddress(uuid, hash));
}

export async function readUploadAddress(uuid: string, hash: string): Promise<VisualResult> {
  // The page exists once infini.wtf has analysed the picture (measured: 4 to 10 s); until then it sends you home.
  if (env.Model.HASH_RE.test(hash)) {
    for (let i = 0; i < ADDRESS_POLLS; i++) {
      const check = await fetchInfini(
        env.Model.buildEndpoint({ kind: 'image-query', hash }),
        { method: 'GET', headers: { Accept: 'application/json' } },
        { force: true, maxBytes: 100_000 }
      );
      if (check.early) return check.early;
      let ready = false;
      try {
        ready = check.response.ok && JSON.parse(check.text || '')?.has_embedding === true;
      } catch {}
      if (ready) break;
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  }
  const res = await fetchInfini(
    env.Model.BASE + '/search-by-upload/' + encodeURIComponent(uuid),
    { method: 'GET', headers: { Accept: 'text/html' } },
    { force: true, maxBytes: 600_000 }
  );
  if (res.early) return res.early;
  if (!res.response.ok || !res.text) return fail('The frame’s address could not be read.', 'http-error');
  for (const match of res.text.matchAll(
    /https:\/\/ai-scroller-user-uploads\.s3\.[a-z0-9-]+\.amazonaws\.com\/[^"'\s<>]+/g
  )) {
    const url = match[0].replace(/&amp;/g, '&');
    try {
      if (UPLOAD_STORE.test(url) && new URL(url).pathname.startsWith('/' + uuid + '.'))
        return { ok: true, url };
    } catch {}
  }
  return fail('The frame’s address could not be read.', 'invalid-response');
}

// A site the reader picked, opened by the worker: a page may open a tab only within a few seconds of a press. Only the
// sites on the list, on an https address.
export async function openSite(
  message: VisualMessage,
  sender: RTMessageSender | undefined
): Promise<VisualResult> {
  const href = (
    globalThis.RTReverseSites as { siteUrl?(key: string, image: unknown): string } | undefined
  )?.siteUrl?.(String(message.site || ''), String(message.image || ''));
  if (!href) return fail('Unknown site.', 'invalid-request');
  const tab = sender?.tab;
  await api().tabs!.create({
    url: href,
    ...(Number.isInteger(tab?.index) ? { index: tab!.index! + 1 } : {}),
    ...(Number.isInteger(tab?.windowId) ? { windowId: tab!.windowId } : {})
  });
  return { ok: true };
}

export async function uploadImage(message: VisualMessage): Promise<VisualResult> {
  if (typeof message.dataBase64 !== 'string' || !message.dataBase64) {
    return fail('Provide an image file to search.', 'invalid-request');
  }
  const type = String(message.mimeType || '').toLowerCase();
  const ext = ALLOWED_IMAGE_TYPES.get(type);
  if (!ext) return fail('Unsupported image format.', 'invalid-request');
  const mimeType = type === 'image/jpg' ? 'image/jpeg' : type;
  let bytes: Uint8Array<ArrayBuffer> | null;
  try {
    bytes = base64ToBytes(message.dataBase64);
  } catch {
    return fail('Invalid image data.', 'invalid-request');
  }
  if (!bytes?.byteLength) return fail('Image file is empty or too large (max 10 MB).', 'invalid-request');

  const hash = await sha256Hex(bytes);
  return withSlot(async () => {
    // Hash check first: skip uploading completely when infini.wtf already indexed this image.
    const statusUrl = env.Model.buildEndpoint({ kind: 'image-query', hash });
    const checkRes = await fetchInfini(
      statusUrl,
      { method: 'GET', headers: { Accept: 'application/json' } },
      { force: Boolean(message.force), maxBytes: 100_000 }
    );
    if (!checkRes.early && checkRes.response.ok) {
      try {
        const json = JSON.parse(checkRes.text || '');
        const uuid = typeof json?.uuid === 'string' && env.Model.UUID_RE.test(json.uuid) ? json.uuid : '';
        if (uuid) {
          return { ok: true, hash, uuid, hasEmbedding: json?.has_embedding === true, uploaded: false };
        }
      } catch {}
    }

    const form = new FormData();
    form.append('image', new Blob([bytes], { type: mimeType }), 'query.' + ext);
    form.append('image_hash', hash);

    const postUrl = env.Model.buildEndpoint({ kind: 'image-upload' });
    const uploadRes = await fetchInfini(
      postUrl,
      { method: 'POST', body: form, headers: { Accept: 'application/json, text/vnd.turbo-stream.html' } },
      { timeoutMs: UPLOAD_TIMEOUT_MS, force: Boolean(message.force), maxBytes: 250_000 }
    );
    if (uploadRes.early) return uploadRes.early;

    const { response, text: bodyText } = uploadRes;
    if (!response.ok) {
      return fail('Image upload failed (HTTP ' + response.status + ').', 'http-error', {
        status: response.status
      });
    }

    let uuid = '';
    let hasEmbedding = false;
    const uploadRedirect = /\/search-by-upload\/([A-Za-z0-9_-]{4,80})/.exec(response.url || '');
    if (uploadRedirect && env.Model.UUID_RE.test(uploadRedirect[1])) uuid = uploadRedirect[1];

    if (bodyText && (bodyText.trim()[0] === '{' || bodyText.includes('"uuid"'))) {
      try {
        const json = JSON.parse(bodyText);
        if (typeof json?.uuid === 'string' && env.Model.UUID_RE.test(json.uuid)) uuid = json.uuid;
        hasEmbedding = json?.has_embedding === true;
      } catch {}
    }
    if (!uuid && bodyText) {
      const match = bodyText.match(/\/search-by-upload\/([A-Za-z0-9_-]{4,80})/);
      if (match && env.Model.UUID_RE.test(match[1])) uuid = match[1];
    }
    if (!uuid) {
      const pollRes = await fetchInfini(
        statusUrl,
        { method: 'GET', headers: { Accept: 'application/json' } },
        { maxBytes: 100_000 }
      );
      if (!pollRes.early && pollRes.response.ok) {
        try {
          const json = JSON.parse(pollRes.text || '');
          if (typeof json?.uuid === 'string' && env.Model.UUID_RE.test(json.uuid)) uuid = json.uuid;
          hasEmbedding = json?.has_embedding === true;
        } catch {}
      }
    }

    return { ok: true, hash, uuid, hasEmbedding: hasEmbedding && Boolean(uuid), uploaded: true };
  });
}

export async function fetchVideo(message: VisualMessage): Promise<VisualResult> {
  const videoUrl = env.Model.safeVideoUrl(message.url);
  if (!videoUrl) return fail('Invalid visual video URL.', 'invalid-request');
  return dedupeRead('vid|' + videoUrl, async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), VIDEO_TIMEOUT_MS);
    try {
      const response = await fetch(videoUrl, {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
        signal: controller.signal
      });
      if (!response.ok) {
        await response.body?.cancel?.().catch(() => {});
        return fail('Video preview unavailable (HTTP ' + response.status + ').', 'http-error');
      }
      const bytes = await readBoundedBytes(response, controller, MAX_VIDEO_BYTES);
      if (!bytes || !bytes.byteLength) return fail('Video preview exceeds size limit.', 'invalid-response');
      return { ok: true, base64: bytesToBase64(bytes), mimeType: 'video/mp4', bytes: bytes.byteLength };
    } catch {
      return fail('Video preview failed to load.', 'network-error');
    } finally {
      clearTimeout(timer);
    }
  });
}

export function cleanDownloadFilename(value: unknown, fallback = 'visual-result.webp'): string {
  if (env.DownloadModel?.safeFilename) {
    const base = String(value || '').replace(/[\\/]/g, '-');
    return env.DownloadModel.safeFilename(base, fallback);
  }
  const clean = String(value || '')
    .replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, '-')
    .trim()
    .slice(0, 140);
  return clean || fallback;
}

export async function downloadMedia(message: VisualMessage): Promise<VisualResult> {
  const rawUrl = message.url;
  const safeUrl =
    env.Model.safeDownloadUrl(rawUrl) || env.Model.safeImageUrl(rawUrl) || env.Model.safeVideoUrl(rawUrl);
  if (!safeUrl) return fail('Invalid visual media download URL.', 'invalid-request');
  const filename = cleanDownloadFilename(
    message.filename,
    safeUrl.includes('.mp4') ? 'visual-result.mp4' : 'visual-result.webp'
  );
  const runtime = api();
  if (!runtime?.downloads?.download) return fail('Downloads are unavailable.', 'unavailable');
  try {
    const id = await runtime.downloads.download({
      url: safeUrl,
      filename,
      conflictAction: 'uniquify',
      saveAs: false
    });
    if (!Number.isInteger(id) || id <= 0) throw Error('Download did not start.');
    return { ok: true };
  } catch (error) {
    return fail((error as Error)?.message || 'Unable to download visual media.', 'download-error');
  }
}

export async function hostAccess(origin: string): Promise<boolean> {
  const perms = api()?.permissions;
  if (!perms?.contains) return true;
  try {
    return await perms.contains({ origins: [origin] });
  } catch {
    return true;
  }
}
