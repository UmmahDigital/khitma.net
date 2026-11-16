import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { cacheControl, encode, FOR_BROWSERS, FOR_PREVIEWS, isBrowserNavigation, NOT_FOUND } from './response.js';

test('someone opening the link gets a copy the CDN keeps a day; link previews, 5 minutes; a missing group, a minute', () => {
  assert.equal(cacheControl({ stale: false, browser: true, found: true }), FOR_BROWSERS);
  assert.equal(cacheControl({ stale: false, browser: true, found: false }), FOR_BROWSERS);
  assert.equal(cacheControl({ stale: false, browser: false, found: true }), FOR_PREVIEWS);
  assert.equal(cacheControl({ stale: false, browser: false, found: false }), NOT_FOUND);
  assert.match(FOR_BROWSERS, /\bmax-age=0\b.*\bs-maxage=86400\b/);
  assert.match(FOR_PREVIEWS, /\bmax-age=0\b.*\bs-maxage=300\b/);
});

test('the last copy of the page, kept while the site was unreachable, is kept by nobody', () => {
  assert.equal(cacheControl({ stale: true, browser: true, found: true }), 'no-store');
  assert.equal(cacheControl({ stale: true, browser: false, found: true }), 'no-store');
});

test('a browser says it is opening a page; preview fetchers and older browsers send nothing', () => {
  assert.equal(isBrowserNavigation('document'), true);
  for (const value of [undefined, '', 'empty', 'iframe', 'image', 'DOCUMENT ']) {
    assert.equal(isBrowserNavigation(value), false, String(value));
  }
});

const PAGE = '<!doctype html><html lang="ar"><head><title>ختمة العائلة</title></head><body>' + 'ختمة '.repeat(5000) + '</body></html>';

test('the page is sent compressed: brotli if accepted, else gzip, else as it is', () => {
  const br = encode(PAGE, 'gzip, deflate, br, zstd');
  assert.equal(br.encoding, 'br');
  assert.equal(brotliDecompressSync(br.body).toString('utf8'), PAGE);
  assert.ok(br.body.length < Buffer.byteLength(PAGE) / 10);

  const gzip = encode(PAGE, 'gzip, deflate');
  assert.equal(gzip.encoding, 'gzip');
  assert.equal(gunzipSync(gzip.body).toString('utf8'), PAGE);

  for (const header of [undefined, '', 'identity', 'deflate']) {
    const plain = encode(PAGE, header);
    assert.equal(plain.encoding, null, String(header));
    assert.equal(plain.body.toString('utf8'), PAGE);
  }
});

test('a coding refused with q=0 is not used', () => {
  assert.equal(encode(PAGE, 'br;q=0, gzip').encoding, 'gzip');
  assert.equal(encode(PAGE, 'BR;Q=0.5').encoding, 'br');
  assert.equal(encode(PAGE, 'br;q=0, gzip;q=0').encoding, null);
});
