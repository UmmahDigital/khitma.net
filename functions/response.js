// How the preview function answers: compressed (Hosting compresses only static files), and kept by Hosting's CDN for as
// long as what asked for it allows. firebase.json sets no Cache-Control for /group/{id}: a header rule there would
// override these.
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

/**
 * For link previews: 5 minutes, so that a preview shows the khitma's progress as it is (a link posted in a WhatsApp
 * group is opened in bursts). A missing group: a minute. Browsers always revalidate: the page names the release's
 * bundles.
 */
export const FOR_PREVIEWS = 'public, max-age=0, s-maxage=300';
export const NOT_FOUND = 'public, max-age=0, s-maxage=60';

/**
 * For someone opening the link: a day. What a browser uses of the page changes only with a release, and Hosting
 * empties the CDN on every deploy. The app has no service worker (README, "Updates"), so every time a member opens a
 * group, the page comes from here or from the CDN: kept a day, the CDN answers, as it does for the app's other pages,
 * instead of this function, which takes about half a second more.
 */
export const FOR_BROWSERS = 'public, max-age=0, s-maxage=86400';

/** Browsers say they're opening a page; link previews' fetchers don't. Older browsers count as previews: 5 minutes. */
export function isBrowserNavigation(secFetchDest) {
  return secFetchDest === 'document';
}

export function cacheControl({ stale, browser, found }) {
  if (stale) {
    // The last copy of index.html, the site being unreachable: not for keeping.
    return 'no-store';
  }
  if (browser) {
    return FOR_BROWSERS;
  }
  return found ? FOR_PREVIEWS : NOT_FOUND;
}

/** Whether an Accept-Encoding header accepts `coding` (and doesn't refuse it with q=0). */
function accepts(acceptEncoding, coding) {
  return String(acceptEncoding || '')
    .toLowerCase()
    .split(',')
    .some((part) => {
      const [token, ...params] = part.trim().split(';');
      const q = params.map((param) => param.trim()).find((param) => param.startsWith('q='));
      return token.trim() === coding && !(q && Number(q.slice(2)) === 0);
    });
}

/**
 * The page as the requester can take it: brotli (about 16 kB instead of 114), else gzip, else as it is. Brotli's
 * quality 6 takes a few milliseconds; its best, 11, takes a quarter of a second for 2 kB less.
 */
export function encode(html, acceptEncoding) {
  const page = Buffer.from(html, 'utf8');
  if (accepts(acceptEncoding, 'br')) {
    return { body: brotliCompressSync(page, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } }), encoding: 'br' };
  }
  if (accepts(acceptEncoding, 'gzip')) {
    return { body: gzipSync(page, { level: 6 }), encoding: 'gzip' };
  }
  return { body: page, encoding: null };
}
