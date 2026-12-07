/* The reverse image search sites, shared by the page (reverse-search.js) and the worker, which opens a site itself when
   the picture's address took longer than a press may wait (visual-search-broker.js, open-site). */
import type { ReverseProvider, ReverseSitesApi } from './controller/types';

interface ReverseSiteDefinition extends ReverseProvider {
  url(image: string): string;
}

(() => {
  'use strict';
  if (globalThis.RTReverseSites) return;
  const enc = encodeURIComponent;
  const PROVIDERS = Object.freeze(
    (
      [
        {
          key: 'google',
          setting: 'reverseGoogle',
          name: 'Google Lens',
          on: true,
          url: (u) => 'https://lens.google.com/uploadbyurl?url=' + enc(u)
        },
        {
          key: 'bing',
          setting: 'reverseBing',
          name: 'Bing Visual Search',
          on: true,
          url: (u) =>
            'https://www.bing.com/images/search?view=detailv2&iss=sbi&form=SBIVSP&sbisrc=UrlPaste&q=imgurl:' +
            enc(u)
        },
        {
          key: 'yandex',
          setting: 'reverseYandex',
          name: 'Yandex Images',
          on: true,
          url: (u) => 'https://yandex.com/images/search?rpt=imageview&url=' + enc(u)
        },
        {
          key: 'tineye',
          setting: 'reverseTineye',
          name: 'TinEye',
          on: true,
          url: (u) => 'https://tineye.com/search?url=' + enc(u)
        },
        {
          key: 'copyseeker',
          setting: 'reverseCopyseeker',
          name: 'Copyseeker',
          note: 'Copies elsewhere',
          on: false,
          url: (u) => 'https://copyseeker.net/discovery?imageUrl=' + enc(u)
        },
        {
          key: 'saucenao',
          setting: 'reverseSaucenao',
          name: 'SauceNAO',
          note: 'Art and manga',
          on: false,
          url: (u) => 'https://saucenao.com/search.php?url=' + enc(u)
        },
        {
          key: 'ascii2d',
          setting: 'reverseAscii2d',
          name: 'ascii2d',
          note: 'Japanese art',
          on: false,
          url: (u) => 'https://ascii2d.net/search/url/' + enc(u)
        },
        {
          key: 'iqdb',
          setting: 'reverseIqdb',
          name: 'IQDB',
          note: 'Anime boards',
          on: false,
          url: (u) => 'https://iqdb.org/?url=' + enc(u)
        },
        {
          key: 'tracemoe',
          setting: 'reverseTracemoe',
          name: 'trace.moe',
          note: 'Anime scenes',
          on: false,
          url: (u) => 'https://trace.moe/?url=' + enc(u)
        },
        {
          key: 'animetrace',
          setting: 'reverseAnimetrace',
          name: 'AnimeTrace',
          note: 'Who is it?',
          on: false,
          url: (u) => 'https://www.animetrace.com/?url=' + enc(u)
        },
        {
          key: 'imgops',
          setting: 'reverseImgops',
          name: 'ImgOps',
          note: 'All tools',
          on: false,
          url: (u) => 'https://imgops.com/' + u
        },
        {
          key: 'fotoforensics',
          setting: 'reverseFotoforensics',
          name: 'FotoForensics',
          note: 'Was it edited?',
          on: false,
          url: (u) => 'https://fotoforensics.com/upload-url.php?url=' + enc(u)
        }
      ] satisfies ReverseSiteDefinition[]
    ).map<Readonly<ReverseSiteDefinition>>(Object.freeze)
  );

  // The address a site can read: the original on i.redd.it when the preview's name gives it away, since a preview is
  // resized and signed. Other hosts' stills are used as they are.
  function publicImage(value: unknown) {
    let url;
    try {
      url = new URL(String(value || '').replace(/&amp;/gi, '&'));
    } catch {
      return '';
    }
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return '';
    const host = url.hostname.toLowerCase();
    if (host === 'i.redd.it') return url.origin + url.pathname;
    if (host === 'preview.redd.it') {
      const name = /^\/(?:[^/]*-v0-)?([a-z0-9]{8,20}\.(?:jpe?g|png|gif|webp))$/i.exec(url.pathname)?.[1];
      if (name) return 'https://i.redd.it/' + name;
    }
    return url.href;
  }
  // The site's page for a picture, or '' for an unknown site or an address it must not be given.
  function siteUrl(key: string, image: unknown) {
    const site = PROVIDERS.find((p) => p.key === key),
      url = publicImage(image);
    return site && url ? site.url(url) : '';
  }
  globalThis.RTReverseSites = Object.freeze({
    PROVIDERS,
    publicImage,
    siteUrl
  }) as unknown as ReverseSitesApi;
})();
