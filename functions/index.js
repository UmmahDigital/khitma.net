import { onRequest } from 'firebase-functions/v2/https';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { previewText, previewUrl, withPreview } from './preview.js';
import { cacheControl, encode, isBrowserNavigation } from './response.js';
import { createShell, RETRY_PAGE, siteOrigin } from './shell.js';

// See preview.js. Firebase Hosting rewrites /group/{id} here (firebase.json); every other path is untouched.

initializeApp();
const db = getFirestore();
const shell = createShell();

/** The address shared links use, for og:url (local testing sets another). */
const SITE = process.env.SITE_ORIGIN || 'https://khitma.net';

/** The {id} of /group/{id}, if it can be a Firestore document id. */
function groupId(path) {
  try {
    const id = decodeURIComponent(String(path).split('/')[2] || '');
    return /^[\w-]{1,128}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

export const groupPreview = onRequest(
  // One warm instance (about $8 a month) spares the people who open a shared link a cold start of a second or more;
  // set minInstances to 0 to drop it. The function is mostly waiting on Firestore, so one instance serves many at once.
  {
    region: 'us-central1',
    // Hosting calls it without credentials, like any visitor.
    invoker: 'public',
    memory: '256MiB',
    concurrency: 80,
    minInstances: 1,
    maxInstances: 10,
    timeoutSeconds: 10,
  },
  async (req, res) => {
    const origin = siteOrigin(req.get('x-forwarded-host'), SITE);
    const id = groupId(req.path);
    // Both at once: the page itself, and the khitma for its preview tags.
    const [page, group] = await Promise.allSettled([shell(origin), id ? db.collection('groups').doc(id).get() : null]);
    if (page.status === 'rejected') {
      console.error(page.reason);
      res.status(503).set('Cache-Control', 'no-store').set('Retry-After', '2').type('html').send(RETRY_PAGE);
      return;
    }
    let html = page.value.html;
    let found = false;
    if (group.status === 'rejected') {
      // The app itself still works without the preview tags.
      console.error(group.reason);
    } else if (group.value?.exists) {
      try {
        const lang = typeof req.query.hl === 'string' ? req.query.hl : undefined;
        html = withPreview(html, { ...previewText(group.value.data(), lang), url: previewUrl(SITE, id, lang) });
        found = true;
      } catch (error) {
        console.error(error);
      }
    }
    // How long Hosting's CDN keeps it (response.js), and a copy for each kind of request: compressed or not, and for
    // someone opening the link or a link preview.
    const browser = isBrowserNavigation(req.get('sec-fetch-dest'));
    const { body, encoding } = encode(html, req.get('accept-encoding'));
    res
      .set('Cache-Control', cacheControl({ stale: page.value.stale, browser, found }))
      .set('Vary', 'Accept-Encoding, Sec-Fetch-Dest')
      .set('X-Robots-Tag', 'noindex');
    if (encoding) {
      res.set('Content-Encoding', encoding);
    }
    res.status(200).type('html').send(body);
  }
);
